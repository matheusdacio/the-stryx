// Ligação do Stryx Mesa com a MR-18 pela USB.
//   ponte            lê linhas "/endereco valor" na entrada e manda pra mesa;
//                    escreve "ligada", "desligada" e "midi <hex>" na saída
//   ponte qr <texto> desenha um QR code em linhas de 0 e 1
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
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in procura() }
RunLoop.main.run()
