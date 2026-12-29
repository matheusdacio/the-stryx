// Mesa de mentira pros testes: responde às perguntas da rede como a MR-18 e
// aplica o que chega pela "USB" (ponte-falsa.js, em texto, nível em dB)
import { Buffer } from 'node:buffer'
import dgram from 'node:dgram'
import { writeFileSync } from 'node:fs'
import { FONTES, PARES, RETORNOS, COMPLETO, abrir, doisLados, elo, envio, envioDoClick, faderDoCanal, montar, paraDb, paraNivel, pontoDoEnvio, volume } from '../protocolo.js'

const NOMES = ['Bumbo', 'Caixa', 'Tom 1', 'Tom 2', 'Over L', 'Over R', 'Surdo', 'Baixo', 'Violao', 'Gtr Base', 'Gtr Solo',
  'Teclado', 'Ana', 'Bia', 'Caio', 'Davi']
const DONOS = ['Davi', 'Edu', 'Ana', 'Bia', 'Caio', 'Fabi']
const DO_PA = /^\/(headamp|lr|dca)\/|\/(preamp|gate|dyn|eq|grp|automix|insert)\/|\/mix\/(lr|pan|on)$|\/mix\/(0[7-9]|10)\/level$/

export function estadoInicial() {
  const e = new Map(COMPLETO.filter((x) => DO_PA.test(x)).map((x) => [x, /\/on$|\/lr$/.test(x) ? 1 : 0.5]))
  for (const x of e.keys()) {
    if (/ratio$/.test(x)) e.set(x, 5) // 3:1
    else if (/(mode|keysrc|insrc|rtnsrc|rtnsw|hpon|invert|group|phantom)$|gate\/on$|insert\/on$|filter\/on$/.test(x)) e.set(x, 0)
    else if (/type$/.test(x)) e.set(x, 2)
    else if (/dca$|mute$/.test(x)) e.set(x, 1)
    else if (/headamp.*gain$/.test(x)) e.set(x, 32 / 72) // 20 dB
  }
  for (const x of COMPLETO) if (!e.has(x)) e.set(x, 0) // a mesa responde a tudo que existe
  e.set('/lr/eq/on', 0)
  for (const n of PARES) e.set(elo(n), n === 5 ? 1 : 0) // os overs andam juntos
  for (let c = 1; c <= 16; c++) e.set(`/ch/${String(c).padStart(2, '0')}/mix/09/level`, 0) // efeito 3 livre
  for (const [c, v] of Object.entries({ 'config/name': '', 'config/color': 7, 'mix/lr': 1, 'preamp/rtnsw': 0, 'config/rtnsrc': 2, 'mix/on': 1, 'mix/fader': 0.75 })) e.set(`/rtn/3/${c}`, v)
  for (const r of RETORNOS) e.set(envioDoClick(r), 0)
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
    this.rajadas = 0
    this.ultimaDoPar = 0
    this.recebidos = []
    this.muda = false
    this.s = dgram.createSocket('udp4')
    this.s.on('message', (b, de) => {
      if (this.muda || Math.random() < this.perda) return
      const m = abrir(b)
      if (!m) return
      this.recebidos.push(m)
      if (m.endereco === '/meters') return this.medidores(String(m.valores[0]), de)
      if (m.endereco === '/xinfo') return this.s.send(this.info(), de.port, de.address)
      if (m.valores.length || !this.estado.has(m.endereco)) return
      const v = this.estado.get(m.endereco)
      const tipo = typeof v === 'string' ? 's' : /color|tap|\/on$|\/lr$|mode|ratio|chlink|type|grp|insrc|keysrc/.test(m.endereco) ? 'i' : 'f'
      this.s.send(montar(m.endereco, v, tipo), de.port, de.address)
    })
    this.pronta = new Promise((ok) => this.s.bind(0, ip, ok))
  }

  // Compressor de mentira: aperta o que passa do threshold
  aperto(canal) {
    const E = (c) => this.estado.get(`/ch/${String(canal).padStart(2, '0')}/${c}`)
    if (this.tocando?.canal !== canal || !E('dyn/on') || !E('preamp/rtnsw')) return 0
    return Math.max(0, this.tocando.db - (E('dyn/thr') * 60 - 60)) * (1 - 1 / RAZOES[E('dyn/ratio')]) * 0.8
  }
  medidores(qual, de) {
    if (qual === '/meters/1') { this.quemOuve = de; return }
    clearInterval(this.medindo)
    const mandar = () => {
      const v = Array.from({ length: 39 }, (_, i) => (i >= 16 && i < 32 ? -this.aperto(i - 15) : 0))
      const b = Buffer.alloc(4 + 4 + v.length * 2)
      b.writeInt32BE(4 + v.length * 2); b.writeInt32LE(v.length, 4); v.forEach((x, i) => b.writeInt16LE(Math.round(x * 256), 8 + i * 2))
      const t = (s) => { const x = Buffer.from(s); return Buffer.concat([x, Buffer.alloc(4 - (x.length % 4))]) }
      this.s.send(Buffer.concat([t(qual), t(',b'), b]), de.port, de.address, () => {})
    }
    this.medindo = setInterval(mandar, 10)
    setTimeout(() => clearInterval(this.medindo), 10000).unref()
  }

  // Medidor dos canais, mandado pelo teste: { canal: dB }
  canaisEm(niveis) {
    if (!this.quemOuve) return
    const v = Array.from({ length: 40 }, (_, i) => niveis[i + 1] ?? -90)
    const b = Buffer.alloc(8 + v.length * 2)
    b.writeInt32BE(4 + v.length * 2); b.writeInt32LE(v.length, 4); v.forEach((x, i) => b.writeInt16LE(Math.round(x * 256), 8 + i * 2))
    const t = (s) => { const x = Buffer.from(s); return Buffer.concat([x, Buffer.alloc(4 - (x.length % 4))]) }
    this.s.send(Buffer.concat([t('/meters/1'), t(',b'), b]), this.quemOuve.port, this.quemOuve.address, () => {})
  }

  info() {
    const t = (s) => { const b = Buffer.from(s); return Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) }
    return Buffer.concat(['/xinfo', ',ssss', '127.0.0.1', 'MR18-TESTE', 'MR18', '1.25'].map(t))
  }

  get porta() { return this.s.address().port }

  // Chegou pela USB: "/endereco valor"
  usb(linha) {
    const [e, t = ''] = linha.split(' ')
    if (!this.estado.has(e)) return
    const fim = e.split('/').pop()
    let v
    if (fim === 'name') v = t.replaceAll('"', '')
    else if (fim === 'rtnsrc') { if (!/^U\d{4}$/.test(t)) return; v = (Number(t.slice(1, 3)) - 1) / 2 }
    else if (fim === 'color') v = Number(t)
    else if (t === 'ON' || t === 'OFF') v = t === 'ON' ? 1 : 0
    else if (e.startsWith('/headamp')) v = (Number(t) + 12) / 72
    else if (fim === 'ratio') v = RAZOES.indexOf(Number(t))
    else if (fim === 'mode' || fim === 'type') v = Number(t)
    else if (e.endsWith('gate/thr')) v = (Number(t) + 80) / 80
    else if (REAIS[fim]) v = Math.max(0, Math.min(1, REAIS[fim](Number(t))))
    else v = Math.round(paraNivel(Number(t)) * 1023) / 1023
    this.estado.set(e, v)
    this.escritas.push([e, v, Date.now()])
    const l = doisLados(e)
    if (l && this.estado.get(elo(Number(l[0].split('/')[2])))) {
      if (Date.now() - this.ultimaDoPar < 15) this.rajadas++
      this.ultimaDoPar = Date.now()
      setTimeout(() => this.estado.set(l.find((x) => x !== e), v), 15)
    }
  }

  fechar() { clearInterval(this.medindo); return new Promise((ok) => this.s.close(ok)) }
}

// Som de mentira: cada canal "toca" conforme o ganho, e a sala sobra em 250 Hz
export class SomFalso {
  constructor(sim) { this.sim = sim; this.tocados = []; this.nivel = {}; this.apito = null }
  E(c, x) { return this.sim.estado.get(`/ch/${String(c).padStart(2, '0')}/${x}`) }
  async gravar(canal, segundos, { aoAndar, ja } = {}) {
    aoAndar?.(ja ? 'indo' : 'esperando')
    await new Promise((ok) => setTimeout(ok, 40))
    aoAndar?.('indo')
    if (this.nivel[canal] === null) throw new Error('Não chegou som nesse canal. Confira o cabo e o phantom.')
    const g = this.sim.estado.get(`/headamp/${String(canal).padStart(2, '0')}/gain`) * 72 - 12
    const amp = 10 ** (((this.nivel[canal] ?? -11) + g - 20) / 20)
    const f = this.apito || 110
    return Float32Array.from({ length: segundos * 48000 }, (_, i) => Math.max(-1, Math.min(1,
      amp * Math.sin((2 * Math.PI * f * i) / 48000) * (this.apito || i % 24000 < 18000 ? 1 : 0.1) + (Math.random() - 0.5) * 0.0005)))
  }
  async tocar(canais, som, mic) {
    let p = 0
    for (const x of som) p = Math.max(p, Math.abs(x))
    this.sim.tocando = { canal: canais[0], db: 20 * Math.log10(p) + (this.E(canais[0], 'preamp/rtntrim') * 36 - 18) }
    this.tocados.push({ canais, mic, pico: this.sim.tocando.db, estado: new Map(this.sim.estado) })
    await new Promise((ok) => setTimeout(ok, 350))
    this.sim.tocando = null
    if (!mic) return null
    const v = 10 ** ((paraDb(this.sim.estado.get('/rtn/4/mix/fader')) + 20) / 20)
    const w = (2 * Math.PI * 250) / 48000, al = Math.sin(w) / 4, A = 10 ** (9 / 40), a0 = 1 + al / A
    const b = [(1 + al * A) / a0, (-2 * Math.cos(w)) / a0, (1 - al * A) / a0], d = [(-2 * Math.cos(w)) / a0, (1 - al / A) / a0]
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0
    return som.map((x) => {
      const y = b[0] * x + b[1] * x1 + b[2] * x2 - d[0] * y1 - d[1] * y2
      x2 = x1; x1 = x; y2 = y1; y1 = y
      return y * v + (Math.random() - 0.5) * 0.02
    })
  }
  parar() {}

  // A banda de mentira: grava em silêncio e "toca" contando o tempo
  banda(args, aoAndar, picos) {
    let t = args.de || 0, acabou
    const fim = new Promise((ok) => { acabou = ok })
    this.fita = { ...args, ligados: null, pulos: [] }
    setTimeout(() => aoAndar('indo'), 5)
    const r = setInterval(() => { t += 0.5; aoAndar({ t, ...(picos ? { picos } : {}) }) }, this.passoMs || 20)
    const parar = (erro = null) => { clearInterval(r); acabou(erro); return fim }
    this.cair = (m) => parar(new Error(m))
    return { fim, parar: () => parar(), mandar: (l) => { this.fita.pulos.push(l); t = Number(l.split(' ')[1]) } }
  }
  gravarBanda(arquivo, aoAndar) {
    writeFileSync(arquivo, 'som')
    return this.banda({ arquivo }, aoAndar, this.picos || [-3, -8, -14, -12, -18, -18, -20, -11, -90, -15, -13, -16, -0.2, -14, -10, -16].map(Math.round))
  }
  tocarBanda(arquivo, de, volumes, aoAndar) { return this.banda({ arquivo, de, volumes }, aoAndar) }
}

export function clickFalso(registro) {
  return (canais) => { registro.push(['abriu', canais]); return { mandar: (l) => registro.push(l), fechar: () => registro.push('fechou') } }
}
