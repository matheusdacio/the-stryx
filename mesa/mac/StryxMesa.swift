// Aplicativo do Mac: abre o Stryx Mesa (um programa em Node), mostra se está
// ligado e encerra direito. Fechar por aqui devolve o que estiver em aberto
// na mesa, como uma voz no Falar
import AppKit

final class Programa: NSObject, NSApplicationDelegate {
    let janela = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 420, height: 170), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    let titulo = NSTextField(labelWithString: "Abrindo…")
    let detalhe = NSTextField(wrappingLabelWithString: "")
    lazy var abrir = NSButton(title: "Abrir a tela", target: self, action: #selector(abrirTela))
    var processo: Process?
    var saida = ""
    var saindo = false
    var acordado: NSObjectProtocol?
    let ponta = Pipe() // enquanto aberta, o programa vive
    var sinal: DispatchSourceSignal?
    let porta = ProcessInfo.processInfo.environment["STRYX_PORTA"] ?? "4747"

    func applicationDidFinishLaunching(_ n: Notification) {
        montarMenu()
        titulo.font = .boldSystemFont(ofSize: 17)
        detalhe.textColor = .secondaryLabelColor
        abrir.keyEquivalent = "\r"
        abrir.isEnabled = false
        let encerrar = NSButton(title: "Encerrar", target: NSApp, action: #selector(NSApplication.terminate(_:)))
        let botoes = NSStackView(views: [abrir, encerrar])
        let pilha = NSStackView(views: [titulo, detalhe, botoes])
        pilha.orientation = .vertical
        pilha.alignment = .leading
        pilha.spacing = 12
        pilha.edgeInsets = NSEdgeInsets(top: 20, left: 20, bottom: 20, right: 20)
        janela.contentView = pilha
        detalhe.widthAnchor.constraint(equalToConstant: 380).isActive = true
        janela.title = "Stryx Mesa"
        janela.isReleasedWhenClosed = false
        janela.center()
        janela.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        // No meio do show o Mac não pode dormir nem desacelerar o programa
        acordado = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleSystemSleepDisabled], reason: "Atendendo a banda")
        signal(SIGTERM, SIG_IGN)
        sinal = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        // Fora da fila principal: encerrar espera respostas que chegam por ela
        sinal?.setEventHandler { RunLoop.main.perform { NSApp.terminate(nil) } }
        sinal?.resume()
        ligar()
    }

    // Vale também enquanto o aplicativo espera pra encerrar
    func naTela(_ fazer: @escaping () -> Void) {
        RunLoop.main.perform(inModes: [.common, .modalPanel], block: fazer)
        CFRunLoopWakeUp(CFRunLoopGetMain())
    }

    func montarMenu() {
        let barra = NSMenu(), item = NSMenuItem(), menu = NSMenu()
        menu.addItem(withTitle: "Abrir a tela", action: #selector(abrirTela), keyEquivalent: "o").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Encerrar Stryx Mesa", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.submenu = menu
        barra.addItem(item)
        NSApp.mainMenu = barra
    }

    func mostrar(_ t: String, _ d: String, pronto: Bool = false) {
        titulo.stringValue = t
        detalhe.stringValue = d
        abrir.isEnabled = pronto
    }

    // Aberto pelo Finder, o aplicativo não conhece os caminhos do Terminal
    func acharNode() -> String? {
        let comuns = ["/opt/homebrew/bin/node", "/usr/local/bin/node", NSHomeDirectory() + "/.volta/bin/node"]
        if let c = comuns.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) { return c }
        let p = Process(), s = Pipe()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-lic", "command -v node"]
        p.standardOutput = s
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return nil }
        let t = String(data: s.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        p.waitUntilExit()
        return t.split(separator: "\n").map(String.init).last { $0.hasPrefix("/") && FileManager.default.isExecutableFile(atPath: $0) }
    }

    func ligar() {
        guard let node = acharNode() else {
            return mostrar("Falta o Node neste Mac", "Instale em nodejs.org e abra o Stryx Mesa de novo.")
        }
        let recursos = Bundle.main.resourceURL!
        let p = Process(), s = Pipe()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [recursos.appendingPathComponent("app/servidor.js").path]
        p.environment = ProcessInfo.processInfo.environment.merging(["STRYX_PONTE": recursos.appendingPathComponent("ponte").path]) { $1 }
        p.standardInput = ponta
        p.standardOutput = s
        p.standardError = s
        s.fileHandleForReading.readabilityHandler = { h in
            guard let t = String(data: h.availableData, encoding: .utf8), !t.isEmpty else { return }
            DispatchQueue.main.async {
                self.saida = String((self.saida + t).suffix(2000))
                if t.contains("Stryx Mesa ligado") {
                    self.mostrar("Stryx Mesa ligado", "Deixe este aplicativo aberto enquanto a banda estiver usando. Feche o M-AIR Edit.", pronto: true)
                }
            }
        }
        p.terminationHandler = { _ in
            self.naTela {
                if self.saindo { return NSApp.reply(toApplicationShouldTerminate: true) }
                self.processo = nil
                if self.saida.contains("já está aberto") {
                    self.mostrar("O Stryx Mesa já está aberto", "Ele está em outra janela, talvez no Terminal. Feche lá e abra de novo por aqui.", pronto: true)
                } else {
                    self.mostrar("O Stryx Mesa parou", "Feche e abra de novo. Se repetir, mande isto: " + self.saida.suffix(300))
                }
                self.janela.makeKeyAndOrderFront(nil)
            }
        }
        do { try p.run(); processo = p } catch { mostrar("Não consegui abrir", error.localizedDescription) }
    }

    @objc func abrirTela() { NSWorkspace.shared.open(URL(string: "http://localhost:\(porta)/mac")!) }

    // Clicar no ícone com ele aberto traz a janela de volta
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows v: Bool) -> Bool {
        janela.makeKeyAndOrderFront(nil)
        return true
    }

    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        guard let p = processo, p.isRunning else { return .terminateNow }
        saindo = true
        mostrar("Encerrando…", "Devolvendo o que estiver em aberto na mesa.")
        p.interrupt()
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { if p.isRunning { p.terminate() } }
        return .terminateLater
    }
}

let app = NSApplication.shared
let programa = Programa()
app.delegate = programa
app.setActivationPolicy(.regular)
app.run()
