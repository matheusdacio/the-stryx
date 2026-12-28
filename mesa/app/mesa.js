// Estado da mesa e tudo que muda nela. Regras que valem sempre:
//  • ligar o programa não manda nada pra mesa
//  • sem uma leitura completa nesta sessão, ninguém muda nada
//  • só vai pra mesa o que alguém mexeu, dentro da lista fechada
//  • a leitura é pela rede (só perguntas) e a gravação é pela USB
import dgram from 'node:dgram'
import { EventEmitter } from 'node:events'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import {
  COMPLETO, ESSENCIAIS, FONTES, PORTA, RETORNOS, abrir, envio, faderDoCanal, montar, paraDb, paraNivel,
  podeGravar, pontoDoEnvio, textoUsb,
} from './protocolo.js'

const PASSO_MS = 50
const SUBIDA_DB_POR_SEG = 12 // descer é na hora; subir é suave, pra não assustar o ouvido
const PISO_DA_SUBIDA = -30 // abaixo disso não se ouve: pula direto
const FALA_SOLTA_MS = 2000
const ANTES_DO_FADER = 3 // ponto do envio: até 3 vem antes do fader

export function proximoPasso(atual, alvo, ms = PASSO_MS) {
  if (alvo <= atual) return alvo
  const teto = Math.max(paraDb(atual) + (SUBIDA_DB_POR_SEG * ms) / 1000, PISO_DA_SUBIDA)
  return Math.min(alvo, paraNivel(teto))
}

// A MR-18 não responde ao chamado geral da rede (testado em 28/12/2026), só a
// pergunta direta. Então pergunta a cada endereço da rede do Mac
export function alvosDaRede(redes = networkInterfaces()) {
  const hosts = new Set(['192.168.1.1']) // a mesa no Wi-Fi dela mesma
  const numero = (ip) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0)
  for (const r of Object.values(redes).flat()) {
    if (!r || r.family !== 'IPv4' || r.internal) continue
    const tamanho = 2 ** 32 - numero(r.netmask)
    if (tamanho > 1024 || tamanho < 4) continue // rede grande demais não é a do roteador; ponto a ponto é VPN
    const base = Math.floor(numero(r.address) / tamanho) * tamanho
    for (let n = base + 1; n < base + tamanho - 1; n++) {
      const ip = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
      if (ip !== r.address) hosts.add(ip)
    }
  }
  return [...hosts].map((host) => ({ host, porta: PORTA }))
}

export class Mesa extends EventEmitter {
  constructor({ usb, pasta, alvos, conferirMs = 500 }) {
    super()
    this.usb = usb
    this.pasta = pasta
    this.alvosFixos = alvos
    this.conferirMs = conferirMs
    this.valores = new Map()
    this.comeco = new Map() // como a mesa estava na primeira leitura da sessão
    this.mudados = new Set() // o que este programa já mudou
    this.alvos = new Map() // para onde cada fader está indo
    this.escritoEm = new Map()
    this.conferencias = new Map()
    this.coletas = new Set()
    this.lidaEm = null
    this.modelo = null
    this.endereco = null
    this.ouvidaEm = 0
    this.fala = null
    this.arquivoDaFala = join(pasta, 'fala-em-aberto.json')
    mkdirSync(join(pasta, 'leituras'), { recursive: true })

    this.rede = dgram.createSocket('udp4')
    this.rede.on('error', () => {})
    this.rede.on('message', (m, de) => this.receber(m, de))
    this.rede.bind(0, () => this.procurar())

    usb.on('mudou', (ligada) => {
      if (ligada && this.fala) this.soltar() // o cabo voltou no meio de uma fala
      this.emit('mudou')
    })
    usb.on('fader', ({ endereco, valor }) => this.avisoDaUsb(endereco, valor))

    this.relogios = [
      setInterval(() => this.andar(), PASSO_MS),
      setInterval(() => this.procurar(), 3000),
      setInterval(() => { if (this.naRede) this.perguntar('/xremote') }, 7000),
    ]
  }

  get naRede() { return Boolean(this.endereco) && Date.now() - this.ouvidaEm < 10000 }
  get pronta() { return Boolean(this.lidaEm) && this.usb.ligada }
  get motivo() {
    if (!this.lidaEm) return 'A mesa ainda não foi lida hoje.'
    if (!this.usb.ligada) return 'O cabo USB da mesa está solto.'
    return null
  }

  // ── Rede: só perguntas ────────────────────────────────────────────
  perguntar(endereco, destino = this.endereco) {
    if (!destino) return
    this.rede.send(montar(endereco), destino.porta, destino.host, () => {})
  }

  procurar() {
    if (this.naRede) {
      this.perguntar('/xinfo')
      if (!this.lidaEm) this.ler()
      return
    }
    if (this.endereco) { this.endereco = null; this.emit('mudou') }
    for (const a of this.alvosFixos || alvosDaRede()) this.perguntar('/xinfo', a)
  }

  receber(buf, de) {
    const m = abrir(buf)
    if (!m || !m.valores.length) return
    if (m.endereco === '/xinfo') {
      if (!/^(MR18|XR18|X18)$/i.test(String(m.valores[2]))) return // as menores têm menos retornos
      const nova = !this.endereco
      if (nova) this.endereco = { host: de.address, porta: de.port }
      else if (de.address !== this.endereco.host) return
      this.ouvidaEm = Date.now()
      this.modelo = { nome: m.valores[1], modelo: m.valores[2], versao: m.valores[3] }
      if (nova) { this.perguntar('/xremote'); this.ler(); this.emit('mudou') }
      return
    }
    if (!this.endereco || de.address !== this.endereco.host) return
    this.ouvidaEm = Date.now()
    const [v] = m.valores
    let pedido = false
    for (const c of this.coletas) {
      if (c.falta.delete(m.endereco)) { c.lidos.set(m.endereco, v); pedido = true }
    }
    if (!pedido && this.lidaEm) this.novidade(m.endereco, v)
  }

  // Mudou por fora (M-AIR Edit, outro aparelho) ou é a conferência do que
  // acabamos de gravar
  novidade(endereco, v) {
    if (!this.valores.has(endereco)) return
    if (this.alvos.has(endereco) || Date.now() - (this.escritoEm.get(endereco) || 0) < 300) return
    if (this.fala?.salvo.has(endereco)) return
    const antes = this.valores.get(endereco)
    if (antes === v) return
    this.valores.set(endereco, v)
    this.emit('mudou')
  }

  avisoDaUsb(endereco, v) {
    if (this.naRede || !this.lidaEm) return // a rede conta melhor
    const antes = this.valores.get(endereco)
    if (antes !== undefined && Math.abs(antes - v) > 0.012) this.novidade(endereco, v)
  }

  async consultar(enderecos, passes = 25) {
    const c = { falta: new Set(enderecos), lidos: new Map() }
    this.coletas.add(c)
    try {
      for (let p = 0; p < passes && c.falta.size && this.endereco; p++) {
        const lista = [...c.falta]
        for (let i = 0; i < lista.length; i += 24) {
          const lote = lista.slice(i, i + 24)
          lote.forEach((e) => this.perguntar(e))
          for (let t = 0; t < 12 && lote.some((e) => c.falta.has(e)); t++) await new Promise((ok) => setTimeout(ok, 10))
        }
      }
    } finally {
      this.coletas.delete(c)
    }
    return c
  }

  // Leitura do estado inteiro. Só vale completa
  ler() {
    if (this.lendo) return this.lendo
    this.lendo = (async () => {
      this.emit('mudou')
      const { lidos, falta } = await this.consultar(ESSENCIAIS)
      if (falta.size) return false
      for (const [e, v] of lidos) {
        if (this.fala?.salvo.has(e) || this.alvos.has(e)) continue
        this.valores.set(e, v)
      }
      if (!this.comeco.size) this.comeco = new Map(this.valores)
      this.lidaEm = Date.now()
      this.guardarCopia()
      return true
    })().finally(() => { this.lendo = null; this.emit('mudou') })
    return this.lendo
  }

  async guardarCopia() {
    const { lidos, falta } = await this.consultar(COMPLETO, 12)
    if (!lidos.size) return
    const nome = new Date().toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')
    writeFileSync(join(this.pasta, 'leituras', `mesa-${nome}.json`),
      JSON.stringify({ mesa: this.modelo, semResposta: [...falta], valores: Object.fromEntries(lidos) }, null, 1))
    this.copia = lidos
  }

  // ── USB: gravar ───────────────────────────────────────────────────
  gravar(endereco, v) {
    if (!podeGravar(endereco)) throw new Error(`Não mudo ${endereco}`)
    if (!this.pronta || !this.usb.enviar(textoUsb(endereco, v))) return false
    this.valores.set(endereco, v)
    this.mudados.add(endereco)
    this.escritoEm.set(endereco, Date.now())
    this.conferirDepois(endereco)
    return true
  }

  // Pergunta de volta se a mesa aplicou. Se não aplicou, tenta mais uma vez
  conferirDepois(endereco, tentativa = 1) {
    clearTimeout(this.conferencias.get(endereco))
    this.conferencias.set(endereco, setTimeout(async () => {
      this.conferencias.delete(endereco)
      if (!this.naRede || this.alvos.has(endereco)) return
      const { lidos } = await this.consultar([endereco], 6)
      const real = lidos.get(endereco)
      const queria = this.valores.get(endereco)
      if (real === undefined || this.conferencias.has(endereco) || this.alvos.has(endereco)) return
      if (Math.abs(real - queria) <= 0.007) {
        if (!this.fala?.salvo.has(endereco)) this.valores.set(endereco, real)
      } else if (tentativa < 3 && this.usb.enviar(textoUsb(endereco, queria))) {
        this.conferirDepois(endereco, tentativa + 1)
      } else {
        this.valores.set(endereco, real)
        this.emit('aviso', `A mesa não aceitou um ajuste em ${endereco}.`)
        this.emit('mudou')
      }
    }, this.conferirMs))
  }

  // Leva um fader até o alvo, subindo suave
  levar(endereco, alvo) {
    if (!podeGravar(endereco)) throw new Error(`Não mudo ${endereco}`)
    if (!this.pronta) return false
    const v = Math.max(0, Math.min(1, alvo))
    // Já está lá: não manda nada
    const indo = this.fala?.salvo.get(endereco) ?? this.alvos.get(endereco) ?? this.valores.get(endereco)
    if (Math.abs(indo - v) < 0.0005) return true
    // Falando agora: guarda pra quando soltar, sem mexer no que está valendo
    if (this.fala?.salvo.has(endereco)) { this.fala.salvo.set(endereco, v); this.guardarFala() }
    else this.alvos.set(endereco, v)
    this.emit('mudou')
    return true
  }

  andar() {
    if (this.fala && Date.now() - this.fala.vistaEm > FALA_SOLTA_MS) this.soltar()
    if (!this.alvos.size) return
    if (!this.pronta) { this.alvos.clear(); return this.emit('mudou') }
    for (const [endereco, alvo] of this.alvos) {
      const v = proximoPasso(this.valores.get(endereco) ?? 0, alvo)
      if (v === alvo) this.alvos.delete(endereco)
      this.gravar(endereco, v)
    }
    this.emit('mudou')
  }

  // Devolve só o que este programa mudou (de um retorno, ou de todos)
  voltarAoComeco(retorno) {
    const dele = (e) => !retorno || e === `/bus/${retorno}/mix/fader` || e.endsWith(`/mix/0${retorno}/level`)
    let n = 0
    for (const e of this.mudados) {
      if (!dele(e) || !this.comeco.has(e) || this.valores.get(e) === this.comeco.get(e)) continue
      if (this.levar(e, this.comeco.get(e))) n++
    }
    return n
  }

  // ── Falar: a voz sai do PA e abre nos retornos enquanto aperta ────
  falar(canal, quem, nivel) {
    if (this.fala) {
      if (this.fala.quem !== quem) return { erro: `${this.fala.nome || 'Outra pessoa'} está falando.` }
      this.fala.vistaEm = Date.now()
      return { ok: true }
    }
    if (!this.pronta) return { erro: this.motivo }
    const fader = faderDoCanal(canal)
    if (!FONTES.some((f) => f.id === canal && canal.startsWith('ch'))) return { erro: 'Esse canal não é de voz.' }
    const depois = RETORNOS.filter((r) => this.valores.get(pontoDoEnvio(canal, r)) > ANTES_DO_FADER)
    if (depois.length) return { erro: `No retorno ${depois.join(', ')} este canal depende do volume do PA. Falar não funciona assim.` }
    const salvo = new Map([[fader, this.alvos.get(fader) ?? this.valores.get(fader)]])
    for (const r of RETORNOS) {
      const e = envio(canal, r)
      salvo.set(e, this.alvos.get(e) ?? this.valores.get(e))
    }
    for (const e of salvo.keys()) this.alvos.delete(e)
    this.fala = { canal, quem, salvo, vistaEm: Date.now(), nome: this.valores.get(`/ch/${canal.slice(2)}/config/name`) }
    this.guardarFala()
    this.gravar(fader, 0) // primeiro sai do PA, depois abre nos retornos
    for (const r of RETORNOS) {
      const e = envio(canal, r)
      if (salvo.get(e) < nivel) this.gravar(e, nivel)
    }
    this.emit('mudou')
    return { ok: true }
  }

  guardarFala() {
    writeFileSync(this.arquivoDaFala, JSON.stringify({ canal: this.fala.canal, salvo: [...this.fala.salvo] }))
  }

  soltar(quem) {
    if (!this.fala || (quem && this.fala.quem !== quem)) return false
    if (!this.usb.ligada) return false // devolve quando o cabo voltar
    const { salvo, canal } = this.fala
    this.fala = null
    const fader = faderDoCanal(canal)
    for (const [e, v] of salvo) if (e !== fader && this.valores.get(e) !== v) this.gravar(e, v)
    this.gravar(fader, salvo.get(fader))
    rmSync(this.arquivoDaFala, { force: true })
    this.emit('mudou')
    return true
  }

  // O programa caiu no meio de uma fala: o técnico decide devolver
  get falaPerdida() { return !this.fala && existsSync(this.arquivoDaFala) }
  devolverFalaPerdida() {
    if (!this.falaPerdida || !this.pronta) return false
    for (const [e, v] of JSON.parse(readFileSync(this.arquivoDaFala, 'utf8')).salvo) this.gravar(e, v)
    rmSync(this.arquivoDaFala, { force: true })
    this.emit('mudou')
    return true
  }

  async fechar() {
    this.soltar()
    this.relogios.forEach(clearInterval)
    this.conferencias.forEach((t) => clearTimeout(t))
    await this.usb.fechar()
    try { this.rede.close() } catch { /* já fechou */ }
  }
}
