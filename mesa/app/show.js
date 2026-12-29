// As músicas do show, na ordem, e qual está valendo pra banda. Quem pode
// troca (o Mac escolhe), e a tela de todos acompanha. O som da mesa só avisa que pareceu acabar: nunca troca sozinho,
// porque não reconhece a música (parada, solo longo, recomeço)
import { EventEmitter } from 'node:events'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tipoPeloNome } from './analise.js'

const texto = (x, max) => (typeof x === 'string' ? x.slice(0, max).trim() : '')
const numero = (x, min, max) => (Number.isFinite(Number(x)) && Number(x) >= min && Number(x) <= max ? Number(x) : null)
const TOQUE_JUNTO_MS = 2000 // dois apertando Próxima juntos no fim da música
const FIM_NA_MAO_MS = 45000 // sem ouvir a mesa, o final da anterior some sozinho

export class Show extends EventEmitter {
  constructor({ pasta, mesa, tempos = {} }) {
    super()
    this.troca = null // { quem, em } da última troca
    this.arquivo = join(pasta, 'show.json')
    this.mesa = mesa
    this.tempos = { comecouMs: 1500, tocouMs: 45000, parouMs: 4000, respiroMs: 1500, juntoMs: TOQUE_JUNTO_MS, ...tempos }
    this.dados = { versao: 0, evento: null, musicas: [], atual: 0, limiar: -45, avisar: true }
    try { Object.assign(this.dados, JSON.parse(readFileSync(this.arquivo, 'utf8'))) } catch { /* ainda sem show */ }
    this.anterior = null // { ate } enquanto a banda termina a anterior
    this.esquecer()
    mesa.on('/meters/1', (v) => this.ouvir(v))
  }

  salvar() {
    writeFileSync(`${this.arquivo}.novo`, JSON.stringify(this.dados))
    renameSync(`${this.arquivo}.novo`, this.arquivo)
    this.emit('mudou')
  }
  esquecer() { Object.assign(this, { sugestao: false, somDesde: null, silencioDesde: null, tocouMs: 0, visto: null }) }
  get atual() { return this.dados.musicas[this.dados.atual] || null }

  // Vem do The Stryx. Guarda só o que a tela usa, com tamanho limitado
  receber(p) {
    const lista = Array.isArray(p?.musicas) ? p.musicas.slice(0, 200) : []
    const musicas = lista.map((m, i) => ({
      id: texto(m?.id, 100) || `m${i}`, titulo: texto(m?.titulo, 200), artista: texto(m?.artista, 200), tom: texto(m?.tom, 20),
      bpm: numero(m?.bpm, 20, 300), cantor: texto(m?.cantor, 100), notas: texto(m?.notas, 4000), cifra: texto(m?.cifra, 40000),
      bloco: texto(m?.bloco, 100), emenda: Boolean(m?.emenda),
    })).filter((m) => m.titulo)
    if (!musicas.length) throw new Error('Esse evento não tem músicas.')
    const mesmo = this.dados.evento?.id === texto(p?.evento?.id, 100)
    const estava = mesmo && this.atual?.id
    const evento = { id: texto(p?.evento?.id, 100), nome: texto(p?.evento?.nome, 200) || 'Show', em: new Date().toISOString() }
    const atual = estava ? Math.max(0, musicas.findIndex((m) => m.id === estava)) : 0
    Object.assign(this.dados, { versao: Date.now(), evento, musicas, atual })
    this.anterior = null
    this.esquecer()
    this.salvar()
    this.emit('musica')
    return musicas.length
  }

  // 'trocou', 'repetida' (outra pessoa acabou de trocar) ou false
  ir(indice, quem = null) {
    if (!Number.isInteger(indice) || !this.dados.musicas[indice]) return false
    if (indice === this.dados.atual) return 'repetida'
    // A tela dele mudou debaixo do dedo: o toque era pra troca que já houve
    if (this.troca && this.troca.quem !== quem && Date.now() - this.troca.em < this.tempos.juntoMs) return 'repetida'
    this.troca = { quem, em: Date.now() }
    const avancou = indice === this.dados.atual + 1
    this.dados.atual = indice
    // Avançou com a banda ainda tocando: o final da anterior fica à vista
    const calada = this.visto && Date.now() - this.visto < 1000 && this.silencioDesde !== null
    this.anterior = avancou && !calada ? { ate: Date.now() + FIM_NA_MAO_MS } : null
    this.esquecer()
    this.salvar()
    this.emit('musica')
    return 'trocou'
  }
  get terminandoAnterior() {
    if (this.anterior && Date.now() > this.anterior.ate) this.anterior = null
    return Boolean(this.anterior)
  }

  // ── Ouvir a mesa: só os instrumentos, porque alguém falando entre as
  // músicas não pode parecer música ─────────────────────────────────
  canais() {
    const nome = (n) => this.mesa.valores.get(`/ch/${String(n).padStart(2, '0')}/config/name`) || ''
    const todos = Array.from({ length: 16 }, (_, i) => i + 1).filter(nome)
    const firmes = todos.filter((n) => !['voz', 'over'].includes(tipoPeloNome(nome(n))))
    return firmes.length ? firmes : todos
  }
  ouvir(medidor, agora = Date.now()) {
    if (!this.dados.musicas.length || !this.mesa.lidaEm) return
    this.nivel = Math.max(...this.canais().map((n) => medidor[n - 1]))
    const passou = this.visto ? Math.min(500, agora - this.visto) : 0
    this.visto = agora
    const som = this.nivel > this.dados.limiar
    this.somDesde = som ? this.somDesde ?? agora : null
    this.silencioDesde = som ? null : this.silencioDesde ?? agora
    const silencio = som ? 0 : agora - this.silencioDesde
    if (this.anterior) {
      if (silencio >= this.tempos.respiroMs) { this.anterior = null; this.esquecer(); this.emit('mudou') }
      return
    }
    if (som) this.tocouMs += passou
    const antes = this.sugestao
    if (som && agora - this.somDesde >= this.tempos.comecouMs) this.sugestao = false // era só uma parada
    if (this.dados.avisar && silencio >= this.tempos.parouMs && this.tocouMs >= this.tempos.tocouMs && this.dados.musicas[this.dados.atual + 1]) this.sugestao = true
    if (antes !== this.sugestao) this.emit('mudou')
  }

  // As cifras são pesadas: a lista vai uma vez só, por aqui
  lista() { return { versao: this.dados.versao, evento: this.dados.evento, musicas: this.dados.musicas } }
  visao(nomeDe) {
    return {
      versao: this.dados.versao, evento: this.dados.evento, total: this.dados.musicas.length, atual: this.dados.atual,
      terminandoAnterior: this.terminandoAnterior,
      troca: this.troca && { nome: this.troca.quem ? nomeDe(this.troca.quem) : 'O Mac', em: this.troca.em },
    }
  }
}
