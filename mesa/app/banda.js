// Quem usa qual retorno, limites e retornos salvos. Fica num arquivo no Mac;
// nada disso vai pra internet
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { FONTES, RETORNOS, elo, envio, paraNivel, volume } from './protocolo.js'

const PADRAO = { aparelhos: {}, retornos: {}, salvos: {}, clicks: {}, nivelDaFala: paraNivel(-10) }
const simples = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

export class Banda {
  constructor(pasta, mesa) {
    this.arquivo = join(pasta, 'banda.json')
    this.mesa = mesa
    this.dados = structuredClone(PADRAO)
    try { Object.assign(this.dados, JSON.parse(readFileSync(this.arquivo, 'utf8'))) } catch { /* primeira vez */ }
  }

  salvar() {
    writeFileSync(`${this.arquivo}.novo`, JSON.stringify(this.dados, null, 1))
    renameSync(`${this.arquivo}.novo`, this.arquivo)
  }

  // ── Aparelhos ─────────────────────────────────────────────────────
  aparelho(token) { return Object.hasOwn(this.dados.aparelhos, token) ? this.dados.aparelhos[token] : null }
  pedir(token, retorno) {
    if (Object.keys(this.dados.aparelhos).length > 60 && !this.aparelho(token)) return false
    this.dados.aparelhos[token] = { retorno, liberado: false, em: new Date().toISOString() }
    this.salvar()
    return true
  }
  liberar(token, sim) {
    if (!this.aparelho(token)) return false
    if (sim) this.dados.aparelhos[token].liberado = true
    else delete this.dados.aparelhos[token]
    this.salvar()
    return true
  }

  // ── Retornos ──────────────────────────────────────────────────────
  nomeDoRetorno(r) { return this.mesa.valores.get(`/bus/${r}/config/name`) || `Retorno ${r}` }
  nomeDaFonte(f) { return this.mesa.valores.get(`${f.base}/config/name`) || '' }

  // Canais em par viram um só: "Over L" e "Over R" → "Over"
  segundoDoPar(f) {
    const n = f.id.startsWith('ch') ? Number(f.id.slice(2)) : 1
    return n % 2 === 0 && Boolean(this.mesa.valores.get(elo(n - 1)))
  }
  nomeDoPar(f) {
    const nome = this.nomeDaFonte(f), n = f.id.startsWith('ch') ? Number(f.id.slice(2)) : 0
    if (n % 2 === 0 || !this.mesa.valores.get(elo(n))) return nome
    const outro = this.nomeDaFonte(FONTES[n])
    let i = 0
    while (i < nome.length && nome[i] === outro[i]) i++
    const comum = nome.slice(0, i).trim()
    return comum.length >= 3 ? comum : [nome, outro].filter(Boolean).join(' + ')
  }

  // Canal de voz da pessoa: o que o técnico escolheu, ou o de mesmo nome
  canalDeVoz(r) {
    const escolhido = this.dados.retornos[r]?.voz
    if (escolhido !== undefined) return escolhido || null
    const nome = simples(this.mesa.valores.get(`/bus/${r}/config/name`))
    return (nome && FONTES.find((f) => f.id.startsWith('ch') && simples(this.nomeDaFonte(f)) === nome)?.id) || null
  }

  teto(r) { return this.dados.retornos[r]?.teto ?? 1 } // +10 dB, o máximo da mesa. O técnico pode baixar no Mac
  // O teto nunca abaixa nada: se já estava acima dele no começo, vale o que estava
  limite(r, endereco) { return Math.max(this.teto(r), this.mesa.comeco.get(endereco) ?? 0) }

  // Todos trocam de música, até o técnico desmarcar alguém
  podeTrocar(token) {
    const a = this.aparelho(token)
    return Boolean(a?.liberado) && !this.dados.retornos[a.retorno]?.naoTroca
  }
  configurar(r, { teto, voz, troca }) {
    const c = (this.dados.retornos[r] ||= {})
    if (teto !== undefined) c.teto = Math.max(0.25, Math.min(1, teto))
    if (voz !== undefined) c.voz = voz
    if (typeof troca === 'boolean') c.naoTroca = !troca
    this.salvar()
  }

  fontes(r) {
    const eu = this.canalDeVoz(r)
    return FONTES.filter((f) => !this.segundoDoPar(f)).map((f) => ({ ...f, nome: this.nomeDoPar(f) })).filter((f) => f.nome).map((f) => {
      const e = envio(f.id, r)
      return {
        id: f.id, nome: f.nome, cor: this.mesa.valores.get(`${f.base}/config/color`) ?? 7,
        v: this.mesa.falaDe(e)?.salvo.get(e) ?? this.mesa.alvos.get(e) ?? this.mesa.valores.get(e) ?? 0,
        max: this.limite(r, e), eu: f.id === eu,
      }
    })
  }
  volume(r) {
    const e = volume(r)
    return { v: this.mesa.alvos.get(e) ?? this.mesa.valores.get(e) ?? 0, max: this.limite(r, e) }
  }

  ajustar(r, fonte, v) {
    if (fonte !== 'volume' && !FONTES.some((f) => f.id === fonte)) return false
    const e = fonte === 'volume' ? volume(r) : envio(fonte, r)
    return this.mesa.levar(e, Math.min(v, this.limite(r, e)))
  }

  // Salva por nome, não por canal: se a ordem da mesa mudar, continua certo
  guardarRetorno(r) {
    this.dados.salvos[r] = {
      em: new Date().toISOString(), volume: this.volume(r).v,
      fontes: Object.fromEntries(this.fontes(r).map((f) => [simples(f.nome), f.v])),
    }
    this.salvar()
  }
  usarSalvo(r) {
    const s = this.dados.salvos[r]
    if (!s) return false
    for (const f of this.fontes(r)) if (Object.hasOwn(s.fontes, simples(f.nome))) this.ajustar(r, f.id, s.fontes[simples(f.nome)])
    return this.ajustar(r, 'volume', s.volume)
  }

  // ── O que cada tela vê ────────────────────────────────────────────
  visaoDoCelular(token) {
    const { mesa } = this
    const geral = { pronta: mesa.pronta, motivo: mesa.motivo }
    const a = this.aparelho(token)
    if (!a) {
      return { ...geral, estado: 'novo', retornos: mesa.lidaEm ? RETORNOS.map((r) => ({ r, nome: this.nomeDoRetorno(r) })) : [] }
    }
    const nome = this.nomeDoRetorno(a.retorno)
    if (!a.liberado) return { ...geral, estado: 'esperando', nome }
    const voz = this.canalDeVoz(a.retorno)
    return {
      ...geral, estado: 'liberado', nome, volume: this.volume(a.retorno), fontes: mesa.lidaEm ? this.fontes(a.retorno) : [],
      salvo: this.dados.salvos[a.retorno]?.em || null, podeFalar: Boolean(voz),
      falando: [...mesa.falas].filter(([q]) => q !== token).map(([, f]) => f.nome),
    }
  }

  visaoDoMac(conectados) {
    const { mesa } = this
    return {
      pronta: mesa.pronta, motivo: mesa.motivo, usb: mesa.usb.ligada, rede: mesa.naRede, modelo: mesa.modelo,
      lendo: Boolean(mesa.lendo), lidaEm: mesa.lidaEm, mudados: mesa.mudados.size, emAberto: mesa.emAberto,
      falando: [...mesa.falas].map(([id, f]) => ({ id, nome: f.nome })), nivelDaFala: this.dados.nivelDaFala,
      retornos: RETORNOS.map((r) => ({
        r, nome: this.nomeDoRetorno(r), teto: this.teto(r), voz: this.canalDeVoz(r), troca: !this.dados.retornos[r]?.naoTroca, volume: this.volume(r).v,
        aparelhos: Object.entries(this.dados.aparelhos).filter(([, a]) => a.retorno === r && a.liberado)
          .map(([t]) => ({ id: t, ligado: conectados.has(t) })),
      })),
      pedidos: Object.entries(this.dados.aparelhos).filter(([, a]) => !a.liberado)
        .map(([t, a]) => ({ id: t, nome: this.nomeDoRetorno(a.retorno) })),
      canais: FONTES.filter((f) => f.id.startsWith('ch')).map((f) => ({ id: f.id, nome: this.nomeDaFonte(f) || f.id })),
    }
  }
}
