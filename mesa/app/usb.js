// Conversa com a ponte em Swift (usb/ponte.swift), que fala MIDI com a mesa.
// Se a ponte cair, ou sair por não achar a mesa, abre outra
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { Buffer } from 'node:buffer'
import { createInterface } from 'node:readline'
import { faderesDoMidi } from './protocolo.js'

export class Usb extends EventEmitter {
  constructor(comando) {
    super()
    this.comando = comando
    this.ligada = false
    this.ligadaEm = 0
    this.fechando = false
    this.abrir()
  }

  abrir() {
    const [programa, ...args] = this.comando
    this.processo = spawn(programa, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    this.processo.stdin.on('error', () => {})
    this.processo.on('error', () => this.mudar(false))
    this.processo.on('close', () => {
      this.mudar(false)
      setTimeout(() => { if (!this.fechando) this.abrir() }, 1000)
    })
    createInterface({ input: this.processo.stdout }).on('line', (linha) => {
      if (linha === 'ligada') this.mudar(true)
      else if (linha === 'desligada') this.mudar(false)
      else if (linha.startsWith('midi ')) {
        // Ao conectar chega uma fila de avisos velhos, de quando ninguém
        // ouvia: não valem mais
        if (Date.now() - this.ligadaEm < 1500) return
        for (const f of faderesDoMidi(Buffer.from(linha.slice(5), 'hex'))) this.emit('fader', f)
      }
    })
  }

  mudar(ligada) {
    if (ligada === this.ligada) return
    this.ligada = ligada
    if (ligada) this.ligadaEm = Date.now()
    this.emit('mudou', ligada)
  }

  enviar(texto) {
    if (!this.ligada) return false
    return this.processo.stdin.write(`${texto}\n`) || true
  }

  // Espera a ponte mandar o que falta antes de sair
  fechar() {
    this.fechando = true
    return new Promise((ok) => {
      if (this.processo.exitCode !== null) return ok()
      this.processo.once('close', ok)
      this.processo.stdin.end()
      setTimeout(() => { this.processo.kill(); ok() }, 1500).unref()
    })
  }
}
