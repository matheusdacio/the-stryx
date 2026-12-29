// Som das caixas: toca ruído rosa pelo Playlist, ouve com um microfone no
// lugar do público e sugere cortes no EQ do Main. Também acha microfonia.
// Só corta; nunca reforça
import { EventEmitter } from 'node:events'
import { acharApito, cortesDaSala, medir, respostaDaSala, ruidoRosa } from './analise.js'
import { paraDb, paraNivel } from './protocolo.js'
import { TIPO_PARAMETRICO, bruto, real } from './regulagem.js'

const PLAYLIST = '/rtn/4/mix/fader'
const CANAIS_DO_RUIDO = [1, 2] // USB que alimenta o Playlist
const dois = (n) => String(n).padStart(2, '0')
const SILENCIO_SEG = 1.5

export class Caixas extends EventEmitter {
  constructor({ mesa, som, ruidoSeg = 10 }) {
    super()
    Object.assign(this, { mesa, som, ruidoSeg })
    this.volume = -40 // do Playlist: começa quase mudo
    this.feitos = [] // o que dá pra desfazer
    Object.assign(this, { fase: 'parada', mic: null, resposta: null, cortes: [], apito: null, erro: null, aviso: null })
  }

  ir(m) { Object.assign(this, m); this.emit('mudou') }
  get ocupada() { return this.fase !== 'parada' }
  conferir() {
    if (this.ocupada) throw new Error('Espere terminar o que está em andamento.')
    if (!this.mesa.pronta) throw new Error(this.mesa.motivo)
    if (!this.mesa.naRede) throw new Error('Isso precisa da mesa na rede, pra conferir cada ajuste.')
    if (this.mesa.falas.size) throw new Error('Espere todos desligarem o Falar.')
  }
  async tentar(fazer) {
    try { await fazer() } catch (e) { this.erro = e.message === 'Parado.' ? null : e.message }
    this.ir({ fase: 'parada' })
  }

  mudarVolume(passo) {
    this.ir({ volume: Math.max(-40, Math.min(0, this.volume + passo)), aviso: null, erro: null })
  }

  // O microfone da sala não pode sair em lugar nenhum: daria microfonia
  async medir(mic) {
    this.conferir()
    this.ir({ fase: 'medindo', mic, erro: null, aviso: null })
    await this.tentar(async () => {
      const m = `/ch/${dois(mic)}`
      const saidas = [`${m}/mix/fader`, ...Array.from({ length: 10 }, (_, i) => `${m}/mix/${dois(i + 1)}/level`)]
      const ruido = ruidoRosa(this.ruidoSeg)
      const silencio = Math.round(SILENCIO_SEG * 48000)
      const tudo = new Float32Array(silencio + ruido.length)
      tudo.set(ruido, silencio)
      const ouvido = await this.mesa.emprestar([...saidas, PLAYLIST], async () => {
        // Um passo de cada vez: o microfone cala antes de o ruído abrir
        if ((await this.mesa.aplicar(saidas.map((e) => [e, 0]))).length) throw new Error('Não consegui calar o microfone da sala. Parei antes de tocar.')
        if ((await this.mesa.aplicar([[PLAYLIST, paraNivel(this.volume)]])).length) throw new Error('A mesa não aceitou o volume do Playlist.')
        return this.som.tocar(CANAIS_DO_RUIDO, tudo, mic)
      })
      const fundo = medir(ouvido.slice(4800, silencio - 4800)), sala = medir(ouvido.slice(silencio + 24000, -24000))
      if (sala.estourou) throw new Error('O microfone da sala estourou. Abaixe o ganho dele ou o volume do ruído.')
      if (sala.medio - fundo.medio < 12) {
        this.ir({ resposta: null, cortes: [], aviso: `O ruído chegou só ${Math.max(0, Math.round(sala.medio - fundo.medio))} dB acima do barulho da sala. Aumente um pouco e meça de novo, com a banda em silêncio.` })
        return
      }
      const resposta = respostaDaSala(ouvido.slice(silencio + 24000, -24000))
      this.ir({ resposta, cortes: cortesDaSala(resposta) })
    })
  }

  // ── EQ das saídas ─────────────────────────────────────────────────
  async faixas(saida) {
    const E = (c) => `${saida}/eq/${c}`
    const v = await this.mesa.conhecer(['on', 'mode', ...[1, 2, 3, 4, 5, 6].flatMap((b) => ['type', 'f', 'g', 'q'].map((x) => `${b}/${x}`))].map(E))
    if (v.get(E('on')) && v.get(E('mode'))) throw new Error('Essa saída usa o EQ gráfico. Mude pra paramétrico no M-AIR Edit, ou ajuste por lá.')
    const pares = []
    const ligado = v.get(E('on'))
    // Desligado, pode ter ajuste velho guardado: zera, pra ligar sem susto
    if (!ligado) {
      for (const b of [1, 2, 3, 4, 5, 6]) pares.push([E(`${b}/type`), TIPO_PARAMETRICO], [E(`${b}/g`), bruto(E(`${b}/g`), 0)])
      pares.push([E('mode'), 0], [E('on'), 1])
    }
    const usadas = [1, 2, 3, 4, 5, 6].map((b) => ({
      b, tipo: ligado ? v.get(E(`${b}/type`)) : TIPO_PARAMETRICO, f: real(E(`${b}/f`), v.get(E(`${b}/f`))), g: ligado ? real(E(`${b}/g`), v.get(E(`${b}/g`))) : 0,
    }))
    return { E, v, pares, usadas, livre: () => usadas.find((x) => x.tipo === TIPO_PARAMETRICO && Math.abs(x.g) < 0.3 && !x.pega) }
  }

  async gravarCortes(saida, cortes, nome) {
    const { E, v, pares, usadas, livre } = await this.faixas(saida)
    for (const c of cortes) {
      const mesma = usadas.find((x) => x.tipo === TIPO_PARAMETRICO && x.g < -0.3 && Math.abs(Math.log2(x.f / c.f)) < 1 / 12)
      const faixa = mesma || livre()
      if (!faixa) throw new Error('Não sobrou faixa livre no EQ dessa saída.')
      faixa.pega = true
      const g = Math.max(-12, (mesma ? mesma.g : 0) + c.g)
      pares.push([E(`${faixa.b}/type`), TIPO_PARAMETRICO], [E(`${faixa.b}/f`), bruto(E(`${faixa.b}/f`), mesma ? mesma.f : c.f)],
        [E(`${faixa.b}/q`), bruto(E(`${faixa.b}/q`), c.q)], [E(`${faixa.b}/g`), bruto(E(`${faixa.b}/g`), g)])
      Object.assign(faixa, { f: c.f, g })
    }
    const ultimo = new Map(pares) // a mesma faixa pode aparecer duas vezes
    // O liga vai por último, com as faixas já no lugar
    const ordem = [...ultimo].sort((a, b) => a[0].endsWith('/on') - b[0].endsWith('/on'))
    const antes = ordem.map(([e]) => [e, v.get(e)]).reverse()
    if ((await this.mesa.aplicar(ordem)).length) {
      await this.mesa.aplicar(antes)
      throw new Error('A mesa não aceitou o EQ, então devolvi como estava.')
    }
    this.feitos.push({ nome, antes })
    this.emit('feito', { texto: nome })
  }

  async aplicarCortes() {
    this.conferir()
    if (!this.cortes.length) throw new Error('Não tem corte pra aplicar.')
    this.ir({ fase: 'aplicando', erro: null })
    await this.tentar(async () => {
      await this.gravarCortes('/lr', this.cortes, `EQ do PA: ${this.cortes.map((c) => `${c.f} Hz ${c.g} dB`).join(', ')}`)
      this.ir({ cortes: [], resposta: null, aviso: 'Aplicado no PA. Meça de novo pra conferir.' })
    })
  }

  // Ouve qualquer canal por 4 segundos atrás de um apito
  async procurarApito(canal) {
    this.conferir()
    this.ir({ fase: 'ouvindo', erro: null, aviso: null, apito: null })
    await this.tentar(async () => {
      const a = acharApito(await this.som.gravar(canal, 4, { ja: true }))
      this.ir({ apito: a, aviso: a ? null : 'Não achei apito nesses 4 segundos. Procure de novo enquanto ele estiver acontecendo.' })
    })
  }
  async cortarApito(saida) {
    this.conferir()
    if (!this.apito) throw new Error('Ache o apito primeiro.')
    const { f } = this.apito
    this.ir({ fase: 'aplicando', erro: null })
    await this.tentar(async () => {
      const nome = saida === 0 ? 'PA' : `retorno de ${this.mesa.valores.get(`/bus/${saida}/config/name`) || saida}`
      await this.gravarCortes(saida === 0 ? '/lr' : `/bus/${saida}`, [{ f, g: -4, q: 8 }], `Microfonia em ${f} Hz: -4 dB no ${nome}`)
      this.ir({ apito: null, aviso: `Cortei ${f} Hz no ${nome}. Se voltar a apitar, procure e corte de novo.` })
    })
  }

  async desfazer() {
    this.conferir()
    const f = this.feitos.at(-1)
    if (!f) throw new Error('Nada pra desfazer aqui.')
    this.ir({ fase: 'aplicando', erro: null })
    await this.tentar(async () => {
      if ((await this.mesa.aplicar(f.antes)).length) throw new Error('A mesa não aceitou tudo. Tente de novo.')
      this.feitos.pop()
      this.ir({ aviso: `Desfeito: ${f.nome}` })
      this.emit('feito', { texto: `Desfeito: ${f.nome}` })
    })
  }

  parar() { this.som.parar() }
  visao() {
    return {
      fase: this.fase, mic: this.mic, volume: this.volume, volumeAtual: Math.round(paraDb(this.mesa.valores.get(PLAYLIST) ?? 0)), resposta: this.resposta?.map((x) => ({ f: x.f, db: Math.round(x.db * 10) / 10 })) || null,
      cortes: this.cortes, apito: this.apito, erro: this.erro, aviso: this.aviso, feitos: this.feitos.map((f) => f.nome),
    }
  }
}
