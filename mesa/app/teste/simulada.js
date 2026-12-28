// Mesa de mentira pros testes: responde às perguntas da rede como a MR-18 e
// aplica o que chega pela "USB" (ponte-falsa.js, em texto, nível em dB)
import { Buffer } from 'node:buffer'
import dgram from 'node:dgram'
import { FONTES, RETORNOS, COMPLETO, abrir, envio, faderDoCanal, montar, paraNivel, pontoDoEnvio, volume } from '../protocolo.js'

const NOMES = ['Bumbo', 'Caixa', 'Tom 1', 'Tom 2', 'Over L', 'Over R', 'Surdo', 'Baixo', 'Violao', 'Gtr Base', 'Gtr Solo',
  'Teclado', 'Ana', 'Bia', 'Caio', 'Davi']
const DONOS = ['Davi', 'Edu', 'Ana', 'Bia', 'Caio', 'Fabi']
const DO_PA = /^\/(headamp|lr|dca)\/|\/(preamp|gate|dyn|eq|grp|automix|insert)\/|\/mix\/(lr|pan|on)$/

export function estadoInicial() {
  const e = new Map(COMPLETO.filter((x) => DO_PA.test(x)).map((x) => [x, /\/on$|\/lr$/.test(x) ? 1 : 0.5]))
  FONTES.forEach((f, i) => {
    e.set(`${f.base}/config/name`, NOMES[i] ?? (f.id === 'aux' ? 'Talkback' : 'Playlist'))
    e.set(`${f.base}/config/color`, i < 7 ? 4 : i < 12 ? 2 : 5)
    e.set(faderDoCanal(f.id), 0.6)
    e.set(`${f.base}/mix/on`, 1)
    for (const r of RETORNOS) { e.set(envio(f.id, r), 0.375); e.set(pontoDoEnvio(f.id, r), 3) }
  })
  for (const r of RETORNOS) {
    e.set(`/bus/${r}/config/name`, DONOS[r - 1])
    e.set(`/bus/${r}/config/color`, 6)
    e.set(volume(r), 0.7)
    e.set(`/bus/${r}/mix/on`, 1)
  }
  return e
}

const REAIS = { hpf: (v) => Math.log(v / 20) / Math.log(20), thr: (v) => (v + 60) / 60, attack: (v) => v / 120, mgain: (v) => v / 24,
  release: (v) => Math.log(v / 5) / Math.log(800), f: (v) => Math.log(v / 20) / Math.log(1000), g: (v) => (v + 15) / 30,
  q: (v) => 1 - Math.log(v / 0.3) / Math.log(10 / 0.3) }
const RAZOES = [1.1, 1.3, 1.5, 2, 2.5, 3, 4, 5, 7, 10, 20, 100]

export class Simulada {
  constructor({ perda = 0, ip = '127.0.0.1' } = {}) {
    this.estado = estadoInicial()
    this.perda = perda
    this.escritas = []
    this.recebidos = []
    this.muda = false
    this.s = dgram.createSocket('udp4')
    this.s.on('message', (b, de) => {
      if (this.muda || Math.random() < this.perda) return
      const m = abrir(b)
      if (!m) return
      this.recebidos.push(m)
      if (m.endereco === '/xinfo') return this.s.send(this.info(), de.port, de.address)
      if (m.valores.length || !this.estado.has(m.endereco)) return
      const v = this.estado.get(m.endereco)
      const tipo = typeof v === 'string' ? 's' : /color|tap|\/on$|\/lr$|mode|ratio|type|grp|insrc|keysrc/.test(m.endereco) ? 'i' : 'f'
      this.s.send(montar(m.endereco, v, tipo), de.port, de.address)
    })
    this.pronta = new Promise((ok) => this.s.bind(0, ip, ok))
  }

  info() {
    const t = (s) => { const b = Buffer.from(s); return Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) }
    return Buffer.concat(['/xinfo', ',ssss', '127.0.0.1', 'MR18-TESTE', 'MR18', '1.25'].map(t))
  }

  get porta() { return this.s.address().port }

  // Chegou pela USB: "/endereco valor"
  usb(linha) {
    const [e, t] = linha.split(' ')
    if (!this.estado.has(e)) return
    const fim = e.split('/').pop()
    let v
    if (t === 'ON' || t === 'OFF') v = t === 'ON' ? 1 : 0
    else if (e.startsWith('/headamp')) v = (Number(t) + 12) / 72
    else if (fim === 'ratio') v = RAZOES.indexOf(Number(t))
    else if (fim === 'mode' || fim === 'type') v = Number(t)
    else if (REAIS[fim]) v = Math.max(0, Math.min(1, REAIS[fim](Number(t))))
    else v = Math.round(paraNivel(Number(t)) * 1023) / 1023
    this.estado.set(e, v)
    this.escritas.push([e, v, Date.now()])
  }

  fechar() { return new Promise((ok) => this.s.close(ok)) }
}
