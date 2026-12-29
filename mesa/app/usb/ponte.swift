// Ligação do Stryx Mesa com a MR-18 pela USB.
//   ponte            lê linhas "/endereco valor" na entrada e manda pra mesa;
//                    escreve "ligada", "desligada" e "midi <hex>" na saída
//   ponte qr <texto> desenha um QR code em linhas de 0 e 1
//   ponte gravar <canal> <segundos> <arquivo> [ja]
//                    espera som no canal e grava só ele (float32, 48 kHz);
//                    com "ja", grava sem esperar
//   ponte tocar <canais> <arquivo> [<canalMic> <gravacao>]
//                    toca um arquivo em canais USB da mesa (ex.: 1,2) e, se
//                    pedir, grava outro canal ao mesmo tempo
//   ponte click <canais>
//                    lê "comecar <bpm>" e "parar" e toca o click
import AVFoundation
import CoreAudio
import CoreImage
import CoreMIDI
import Foundation

setbuf(stdout, nil)

if CommandLine.arguments.count > 2, CommandLine.arguments[1] == "qr" {
    let f = CIFilter(name: "CIQRCodeGenerator")!
    f.setValue(CommandLine.arguments[2].data(using: .utf8), forKey: "inputMessage")
    f.setValue("M", forKey: "inputCorrectionLevel")
    let im = f.outputImage!, l = Int(im.extent.width), a = Int(im.extent.height)
    var px = [UInt8](repeating: 0, count: l * a * 4)
    CIContext().render(im, toBitmap: &px, rowBytes: l * 4, bounds: im.extent, format: .RGBA8, colorSpace: nil)
    for y in 0..<a { print((0..<l).map { px[(y * l + $0) * 4] < 128 ? "1" : "0" }.joined()) }
    exit(0)
}

// ── Áudio ───────────────────────────────────────────────────────────
func acharAudio() -> AudioDeviceID? {
    func addr(_ p: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: p, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    }
    let sistema = AudioObjectID(kAudioObjectSystemObject)
    var a = addr(kAudioHardwarePropertyDevices), tam: UInt32 = 0
    AudioObjectGetPropertyDataSize(sistema, &a, 0, nil, &tam)
    var ids = [AudioDeviceID](repeating: 0, count: Int(tam) / MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(sistema, &a, 0, nil, &tam, &ids)
    return ids.first { d in
        var n = addr(kAudioObjectPropertyName), t = UInt32(MemoryLayout<CFString?>.size)
        var s: Unmanaged<CFString>?
        guard AudioObjectGetPropertyData(d, &n, 0, nil, &t, &s) == noErr, let nome = s?.takeRetainedValue() as String? else { return false }
        return nome.contains("MR18") || nome.contains("XR18") || nome.contains("X18")
    }
}
func sair(_ s: String, _ c: Int32) -> Never { print(s); exit(c) }

if CommandLine.arguments.count > 3, ["gravar", "tocar"].contains(CommandLine.arguments[1]) {
    let arg = CommandLine.arguments
    let gravando = arg[1] == "gravar"
    let canalMic = gravando ? Int(arg[2])! - 1 : arg.count > 5 ? Int(arg[4])! - 1 : -1
    let destinoDoArquivo = gravando ? arg[4] : arg.count > 5 ? arg[5] : ""
    if canalMic >= 0 {
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            print("pedindo")
            let s = DispatchSemaphore(value: 0)
            AVCaptureDevice.requestAccess(for: .audio) { _ in s.signal() }
            _ = s.wait(timeout: .now() + 300)
        }
        if AVCaptureDevice.authorizationStatus(for: .audio) != .authorized { sair("negado", 2) }
    }
    guard let mesa = acharAudio() else { sair("semmesa", 3) }
    let quadrosPedidos = gravando ? Int(Double(arg[3])! * 48000) : 0
    let som: [Float] = gravando ? [] : try! Data(contentsOf: URL(fileURLWithPath: arg[3])).withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    let saidas = gravando ? [] : arg[2].split(separator: ",").map { Int($0)! - 1 }
    let total = gravando ? quadrosPedidos : som.count
    var pego = [Float](), pos = 0, comecou = !gravando || arg.contains("ja"), avisou = false
    pego.reserveCapacity(total + 4096)
    let trava = NSLock(), acabou = DispatchSemaphore(value: 0)
    var proc: AudioDeviceIOProcID?
    AudioDeviceCreateIOProcIDWithBlock(&proc, mesa, nil) { _, ent, _, sai, _ in
        trava.lock(); defer { trava.unlock() }
        var base = 0, n = 0
        for b in UnsafeMutableAudioBufferListPointer(sai) {
            let c = Int(b.mNumberChannels)
            guard let m = b.mData, c > 0 else { continue }
            memset(m, 0, Int(b.mDataByteSize))
            let p = m.assumingMemoryBound(to: Float.self)
            n = Int(b.mDataByteSize) / 4 / c
            for f in 0..<n where pos + f < som.count {
                let v = max(-0.9, min(0.9, som[pos + f]))
                for s in saidas where s >= base && s < base + c { p[f * c + s - base] = v }
            }
            base += c
        }
        pos += n
        base = 0
        for b in UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: ent)) where canalMic >= 0 {
            let c = Int(b.mNumberChannels)
            guard let m = b.mData, c > 0 else { continue }
            if canalMic >= base && canalMic < base + c {
                let p = m.assumingMemoryBound(to: Float.self)
                for f in 0..<(Int(b.mDataByteSize) / 4 / c) {
                    let v = p[f * c + canalMic - base]
                    if !comecou && abs(v) > 0.006 { comecou = true }
                    if comecou && pego.count < total { pego.append(v) }
                }
            }
            base += c
        }
        if gravando ? pego.count >= total : pos >= som.count { acabou.signal() }
    }
    guard AudioDeviceStart(mesa, proc) == noErr else { sair("semsom", 4) }
    print(gravando && !comecou ? "esperando" : "indo")
    let fim = Date().addingTimeInterval(gravando ? 180 : Double(som.count) / 48000 + 3)
    var pronto = false
    while !pronto && Date() < fim {
        pronto = acabou.wait(timeout: .now() + 0.1) == .success
        if gravando && !avisou { trava.lock(); let c = comecou; trava.unlock(); if c { avisou = true; print("indo") } }
    }
    AudioDeviceStop(mesa, proc)
    trava.lock()
    if canalMic >= 0 {
        if gravando && pego.count < total { sair("nada", 5) }
        try! pego.withUnsafeBytes { Data($0) }.write(to: URL(fileURLWithPath: destinoDoArquivo))
    }
    sair("pronto", 0)
}

// ── Click ───────────────────────────────────────────────────────────
// Lê "comecar <bpm>" e "parar". O tempo é contado em amostras: não atrasa
if CommandLine.arguments.count > 2, CommandLine.arguments[1] == "click" {
    let saidas = CommandLine.arguments[2].split(separator: ",").map { Int($0)! - 1 }
    guard let mesa = acharAudio() else { sair("semmesa", 3) }
    var bpm = 0.0, pos = 0.0, vindo: Double? = nil
    let trava = NSLock()
    var proc: AudioDeviceIOProcID?
    AudioDeviceCreateIOProcIDWithBlock(&proc, mesa, nil) { _, _, _, sai, _ in
        trava.lock(); defer { trava.unlock() }
        if let v = vindo { bpm = v; pos = 0; vindo = nil }
        var base = 0, n = 0
        for b in UnsafeMutableAudioBufferListPointer(sai) {
            let c = Int(b.mNumberChannels)
            guard let m = b.mData, c > 0 else { continue }
            memset(m, 0, Int(b.mDataByteSize))
            n = Int(b.mDataByteSize) / 4 / c
            if bpm > 0 {
                let p = m.assumingMemoryBound(to: Float.self), passo = 48000 * 60 / bpm
                for f in 0..<n {
                    let t = pos + Double(f), k = (t / passo).rounded(.down), d = (t - k * passo) / 48000
                    if d < 0.06 {
                        let forte = Int(k) % 4 == 0
                        let v = Float((forte ? 0.4 : 0.28) * sin(2 * .pi * (forte ? 1600 : 1000) * d) * exp(-d * 70))
                        for s in saidas where s >= base && s < base + c { p[f * c + s - base] = v }
                    }
                }
            }
            base += c
        }
        pos += Double(n)
    }
    // Só sai som: sem as entradas, o Mac não pede microfone por causa do click
    var uso = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyIOProcStreamUsage, mScope: kAudioObjectPropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
    var tam: UInt32 = 0
    if let p = proc, AudioObjectGetPropertyDataSize(mesa, &uso, 0, nil, &tam) == noErr, tam > 0 {
        let mem = UnsafeMutableRawPointer.allocate(byteCount: Int(tam), alignment: 16)
        let u = mem.assumingMemoryBound(to: AudioHardwareIOProcStreamUsage.self)
        u.pointee.mIOProc = unsafeBitCast(p, to: UnsafeMutableRawPointer.self)
        if AudioObjectGetPropertyData(mesa, &uso, 0, nil, &tam, mem) == noErr {
            let onde = MemoryLayout<AudioHardwareIOProcStreamUsage>.offset(of: \.mStreamIsOn)!
            for i in 0..<Int(u.pointee.mNumberStreams) { mem.storeBytes(of: UInt32(0), toByteOffset: onde + i * 4, as: UInt32.self) }
            AudioObjectSetPropertyData(mesa, &uso, 0, nil, tam, mem)
        }
        mem.deallocate()
    }
    guard AudioDeviceStart(mesa, proc) == noErr else { sair("semsom", 4) }
    print("indo")
    while let linha = readLine() {
        let l = linha.split(separator: " ")
        trava.lock()
        if l.first == "comecar", l.count > 1, let v = Double(l[1]), v >= 20, v <= 300 { vindo = v }
        if l.first == "parar" { vindo = 0 }
        trava.unlock()
    }
    AudioDeviceStop(mesa, proc)
    sair("pronto", 0)
}

func texto(_ o: MIDIObjectRef, _ p: CFString) -> String {
    var s: Unmanaged<CFString>?
    return MIDIObjectGetStringProperty(o, p, &s) == noErr ? (s!.takeRetainedValue() as String) : ""
}
func eMesa(_ o: MIDIObjectRef) -> Bool {
    var fora: Int32 = 0
    MIDIObjectGetIntegerProperty(o, kMIDIPropertyOffline, &fora)
    let n = texto(o, kMIDIPropertyDisplayName)
    return fora == 0 && (n.contains("MR18") || n.contains("XR18") || n.contains("X18"))
}

var cliente = MIDIClientRef(), entrada = MIDIPortRef(), saida = MIDIPortRef()
var fonte = MIDIEndpointRef(0), destino = MIDIEndpointRef(0)
MIDIClientCreateWithBlock("Stryx Mesa" as CFString, &cliente) { _ in }
MIDIInputPortCreateWithBlock(cliente, "entrada" as CFString, &entrada) { lista, _ in
    for p in lista.unsafeSequence() {
        let b = withUnsafeBytes(of: p.pointee.data) { Array($0.prefix(min(Int(p.pointee.length), 256))) }
        print("midi " + b.map { String(format: "%02x", $0) }.joined())
    }
}
MIDIOutputPortCreate(cliente, "saida" as CFString, &saida)

// O serviço MIDI do Mac se desliga quando ninguém usa. Se cair logo depois de
// a gente abrir, a ligação fica morta e a mesa nunca aparece, nem com o cabo no
// lugar (aconteceu em 29/12). Sem mesa por 5 s, sai; o Stryx Mesa abre outra
var semMesa = 0

func procura() {
    let f = (0..<MIDIGetNumberOfSources()).map { MIDIGetSource($0) }.first(where: eMesa) ?? 0
    let d = (0..<MIDIGetNumberOfDestinations()).map { MIDIGetDestination($0) }.first(where: eMesa) ?? 0
    if f != 0 && d != 0 {
        if f != fonte { MIDIPortConnectSource(entrada, f, nil) }
        if destino == 0 { print("ligada") }
        fonte = f; destino = d
    } else if destino != 0 {
        fonte = 0; destino = 0
        print("desligada")
    }
}

DispatchQueue.global().async {
    while let linha = readLine() {
        let corpo = Array(linha.utf8)
        // Dentro de um SysEx só cabe texto simples
        guard corpo.count < 200, corpo.allSatisfy({ $0 >= 32 && $0 < 127 }) else { continue }
        DispatchQueue.main.async {
            guard destino != 0 else { return }
            let b: [UInt8] = [0xF0, 0x00, 0x20, 0x32, 0x32] + corpo + [0xF7]
            var lista = MIDIPacketList()
            let p = MIDIPacketListInit(&lista)
            _ = MIDIPacketListAdd(&lista, MemoryLayout<MIDIPacketList>.size, p, 0, b.count, b)
            MIDISend(saida, destino, &lista)
        }
    }
    // O Stryx Mesa fechou: sai depois de mandar o que faltava
    DispatchQueue.main.async { exit(0) }
}
procura()
if destino == 0 { print("desligada") }
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
    procura()
    semMesa = destino == 0 ? semMesa + 1 : 0
    if semMesa >= 5 { exit(0) }
}
RunLoop.main.run()
