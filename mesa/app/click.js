// Click individual. O som é um só, no tempo da música atual; ligar é abrir
// o envio dele no próprio retorno. Passa pelo retorno do efeito 3 da mesa,
// alimentado pela USB 17/18, com a saída pro PA fechada
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RETORNOS, envioDoClick } from './protocolo.js'

const V = '/rtn/3'
export const CANAIS_DO_CLICK = [17, 18]
const PAR_USB = 8 // 0 = 1/2, 1 = 3/4 … 8 = 17/18 (conferido na mesa em 29/12/2026)
const CERTO = { 'mix/lr': 0, 'preamp/rtnsw': 1, 'config/rtnsrc': PAR_USB, 'mix/on': 1, 'mix/fader': 0.75 }
const EFEITO = Array.from({ length: 16 }, (_, i) => `/ch/${String(i + 1).padStart(2, '0')}/mix/09/level`)

export class Click extends EventEmitter {
  constructor({ mesa, pasta, abrir }) {
    super()
    Object.assign(this, { mesa, abrir })
    this.arquivo = join(pasta, 'click.json') // como a mesa era antes de preparar
    this.ligados = new Map() // aparelho: retorno
    this.bpm = null
    this.tocando = null // { inicio }
    this.processo = null
    // Se alguém abrir o click no PA por fora, ele para na hora
    mesa.on('mudou', () => { if (this.tocando && !this.preparado) this.parar() })
  }

  get preparado() {
    return Object.entries(CERTO).every(([c, v]) => {
      const x = this.mesa.valores.get(`${V}/${c}`)
      return c === 'mix/fader' ? x > 0.5 : x === v
    })
  }
  get motivo() {
    if (!this.mesa.pronta) return this.mesa.motivo
    if (!this.preparado) return 'Falta preparar o click no Mac.'
    if (!this.bpm) return 'Esta música está sem BPM.'
    return null
  }

  // Uma vez por mesa, na tela do Mac
  async preparar() {
    const { mesa } = this
    if (!mesa.pronta) throw new Error(mesa.motivo)
    if (!mesa.naRede) throw new Error('Pra preparar o click, a mesa precisa estar na rede.')
    const usados = await mesa.conhecer([...EFEITO, `${V}/config/name`, `${V}/config/color`, ...Object.keys(CERTO).map((c) => `${V}/${c}`), ...RETORNOS.map(envioDoClick)])
    const quem = EFEITO.findIndex((e) => usados.get(e) > 0)
    if (quem >= 0) throw new Error(`O efeito 3 está em uso pelo canal ${quem + 1}. Libere ele no M-AIR Edit antes.`)
    const nome = usados.get(`${V}/config/name`)
    if (nome && nome !== 'Click') throw new Error(`O retorno do efeito 3 já se chama "${nome}". Não mexi nele.`)
    if (!existsSync(this.arquivo)) {
      writeFileSync(this.arquivo, JSON.stringify([...usados].filter(([e]) => e.startsWith(V))))
    }
    // Primeiro fecha o PA e confere. Só depois liga a entrada da USB
    const por = async (pares) => { if ((await mesa.aplicar(pares)).length) throw new Error('A mesa não aceitou a preparação do click.') }
    await por([[`${V}/mix/lr`, 0], ...RETORNOS.map((r) => [envioDoClick(r), 0])])
    await por([[`${V}/config/rtnsrc`, PAR_USB], [`${V}/config/name`, 'Click'], [`${V}/config/color`, 3], [`${V}/mix/on`, 1], [`${V}/mix/fader`, 0.75], [`${V}/preamp/rtnsw`, 1]])
    mesa.assumir(V)
    this.emit('mudou')
  }

  async desmontar() {
    if (!existsSync(this.arquivo)) throw new Error('O click não foi preparado por aqui.')
    this.parar()
    this.ligados.clear()
    const antes = new Map(JSON.parse(readFileSync(this.arquivo, 'utf8')))
    const pares = (fim) => [...antes].filter(([e]) => fim === e.endsWith('/mix/lr'))
    // O PA só reabre depois de a USB sair do caminho
    const falta = [...await this.mesa.aplicar(pares(false)), ...await this.mesa.aplicar(pares(true))]
    if (falta.length) throw new Error('A mesa não aceitou tudo. Tente de novo.')
    rmSync(this.arquivo, { force: true })
    this.mesa.assumir(V)
    this.emit('mudou')
  }

  // ── Som ───────────────────────────────────────────────────────────
  mandar(linha) {
    if (!this.processo) {
      this.processo = this.abrir(CANAIS_DO_CLICK, () => { this.processo = null; if (this.tocando) { this.tocando = null; this.emit('mudou') } })
    }
    this.processo.mandar(linha)
  }
  comecar() {
    if (this.motivo) throw new Error(this.motivo)
    // Ninguém ligado não pode estar ouvindo: sobra de um fechamento brusco
    const ouvindo = new Set(this.ligados.values())
    for (const r of RETORNOS) if (!ouvindo.has(r)) this.mesa.levar(envioDoClick(r), 0)
    this.mandar(`comecar ${this.bpm}`)
    this.tocando = { inicio: Date.now() }
    this.emit('mudou')
  }
  parar() {
    if (this.processo) this.mandar('parar')
    this.tocando = null
    this.emit('mudou')
  }
  // Trocou a música: para, e fica pronto no tempo da próxima
  musica(bpm) {
    if (this.tocando) this.parar()
    this.bpm = bpm || null
    this.emit('mudou')
  }

  // ── Cada um ───────────────────────────────────────────────────────
  ligar(token, retorno, v) {
    if (this.motivo) throw new Error(this.motivo)
    this.ligados.set(token, retorno)
    this.mesa.levar(envioDoClick(retorno), v)
    if (!this.tocando) this.comecar()
    this.emit('mudou')
  }
  desligar(token) {
    const retorno = this.ligados.get(token)
    if (!retorno) return
    this.ligados.delete(token)
    if (![...this.ligados.values()].includes(retorno)) this.mesa.levar(envioDoClick(retorno), 0)
    if (!this.ligados.size) this.parar()
    this.emit('mudou')
  }

  visao(token) {
    const ligado = token ? this.ligados.has(token) : this.ligados.size > 0
    return {
      pode: !this.motivo, motivo: this.motivo, preparado: this.preparado, ligado, bpm: this.bpm,
      // Quem não ligou não recebe nada do tempo
      ...(ligado ? { tocando: Boolean(this.tocando), inicio: this.tocando?.inicio ?? null, agora: Date.now() } : {}),
    }
  }

  fechar() {
    this.parar()
    this.processo?.fechar()
    for (const r of new Set(this.ligados.values())) if (this.mesa.pronta) this.mesa.gravar(envioDoClick(r), 0)
    this.ligados.clear()
  }
}
