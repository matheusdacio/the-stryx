// Grava a banda tocando, cada canal separado, e toca de volta pela mesa no
// lugar dos microfones: dá pra regular volumes e retornos com calma, sem
// ninguém tocar. O ganho já vem gravado; ele se acerta na passagem de som
import { EventEmitter } from 'node:events'
import { mkdirSync, readFileSync, readdirSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FONTES, RETORNOS, envio, faderDoCanal } from './protocolo.js'

const CANAIS = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, '0'))
const LIGA = CANAIS.map((c) => `/ch/${c}/preamp/rtnsw`) // troca o microfone pela USB
// O Playlist ouve a USB 1/2, por onde vão voltar o bumbo e a caixa
const PLAYLIST = [faderDoCanal('playlist'), ...RETORNOS.map((r) => envio('playlist', r))]
const NOME = /^banda-\d{4}-\d\d-\d\d-\d{6}$/
const MAXIMO_SEG = 20 * 60
const ESPACO = 5e9 // 20 minutos são uns 3 GB
const ESTOUROU = -1, SEM_SOM = -55
const nomeDe = (c) => `/ch/${c}/config/name`, ganhoDe = (c) => `/headamp/${c}/gain`

export class Fita extends EventEmitter {
  constructor({ mesa, som, pasta, musica }) {
    super()
    Object.assign(this, { mesa, som, musica, pasta: join(pasta, 'gravacoes'), fase: 'parada', id: null, t: 0, picos: null, erro: null, resumo: null, fio: null })
    mkdirSync(this.pasta, { recursive: true })
    this.reler()
    // Cabo solto: não fica preso esperando um som que não vem
    mesa.usb.on('mudou', (ligada) => { if (!ligada && this.fio) { this.erro = 'O cabo USB da mesa soltou.'; this.largar() } })
  }

  ir(m) { Object.assign(this, m); this.emit('mudou') }
  get ocupada() { return this.fase !== 'parada' }
  get semMicrofones() { return ['ligando', 'tocando', 'pausada', 'desligando'].includes(this.fase) }
  caminho(id, fim) { return join(this.pasta, `${id}.${fim}`) }

  reler() {
    this.lista = readdirSync(this.pasta).filter((f) => f.endsWith('.json') && NOME.test(f.slice(0, -5))).sort().reverse()
      .flatMap((f) => { try { return [{ id: f.slice(0, -5), ...JSON.parse(readFileSync(join(this.pasta, f), 'utf8')) }] } catch { return [] } })
  }
  achar(id) {
    const g = this.lista.find((x) => x.id === id)
    if (!g) throw new Error('Não achei essa gravação.')
    return g
  }

  // ── Gravar ────────────────────────────────────────────────────────
  gravar() {
    const { mesa } = this
    if (!mesa.lidaEm || !mesa.usb.ligada) throw new Error(mesa.motivo)
    const d = statfsSync(this.pasta)
    if (d.bavail * d.bsize < ESPACO) throw new Error('Falta espaço no Mac pra gravar. Libere pelo menos 5 GB.')
    const em = new Date(), id = `banda-${em.toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')}`
    const ficha = { em: em.toISOString(), musica: this.musica() || null, nomes: CANAIS.map((c) => mesa.valores.get(nomeDe(c)) || ''), ganhos: CANAIS.map((c) => mesa.valores.get(ganhoDe(c)) ?? null) }
    const maior = CANAIS.map(() => -100)
    this.ir({ fase: 'abrindo', id, t: 0, picos: null, erro: null, resumo: null })
    const fio = this.som.gravarBanda(this.caminho(id, 'wav'), (a) => {
      if (a === 'pedindo') this.ir({ fase: 'permissao' })
      else if (a === 'indo') this.ir({ fase: 'gravando' })
      else if (a?.picos) {
        a.picos.forEach((p, i) => { maior[i] = Math.max(maior[i], p) })
        this.ir({ t: a.t, picos: a.picos })
        if (a.t > MAXIMO_SEG) this.parar()
      }
    })
    this.fio = fio
    fio.fim.then((erro) => {
      this.fio = null
      const segundos = Math.round(this.t)
      if (segundos < 2) {
        rmSync(this.caminho(id, 'wav'), { force: true })
        return this.ir({ fase: 'parada', id: null, picos: null, erro: this.erro || erro?.message || 'Gravação curta demais, não guardei.' })
      }
      writeFileSync(this.caminho(id, 'json'), JSON.stringify({ ...ficha, segundos, picos: maior }, null, 1))
      this.reler()
      this.emit('feito', { texto: `Gravou a banda${ficha.musica ? ` em "${ficha.musica}"` : ''} (${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')})` })
      const quais = (f) => maior.flatMap((p, i) => (f(p) ? [ficha.nomes[i] || `Canal ${i + 1}`] : []))
      this.ir({ fase: 'parada', id: null, picos: null, erro: this.erro || erro?.message || null, resumo: { id, estourou: quais((p) => p >= ESTOUROU), semSom: quais((p) => p < SEM_SOM) } })
    })
  }
  parar() { return this.fio?.parar() }

  // ── Tocar de volta ────────────────────────────────────────────────
  async tocar(id, de = 0) {
    const { mesa } = this
    const g = this.achar(id)
    if (!mesa.pronta) throw new Error(mesa.motivo)
    if (!mesa.naRede) throw new Error('Pra ouvir a gravação, a mesa precisa estar na rede.')
    if (mesa.falas.size) throw new Error('Espere todos desligarem o Falar.')
    const i = CANAIS.findIndex((c, n) => g.nomes[n] !== (mesa.valores.get(nomeDe(c)) || ''))
    if (i >= 0) throw new Error(`Os canais mudaram desde essa gravação: o ${i + 1} era "${g.nomes[i]}" e agora é "${mesa.valores.get(nomeDe(CANAIS[i])) || 'sem nome'}".`)
    this.desistiu = false
    this.ir({ fase: 'ligando', id, t: de, erro: null, resumo: null })
    const por = async (pares) => { if ((await mesa.aplicar(pares)).length) throw new Error('A mesa não aceitou desligar os microfones pra tocar a gravação.') }
    try {
      await mesa.emprestar([...LIGA, ...PLAYLIST], async () => {
        await por(PLAYLIST.map((e) => [e, 0]))
        await por(LIGA.map((e) => [e, 1]))
        this.volumes = await this.igualar(g)
        this.emit('feito', { texto: 'Tocou a gravação, com os microfones desligados' })
        await new Promise((ok) => { this.acabar = ok; if (this.desistiu) ok(); else this.abrir(de) })
        this.ir({ fase: 'desligando' })
        await this.fio?.parar()
      })
      if (!mesa.emAberto) this.emit('feito', { texto: 'Ligou os microfones de novo' })
    } catch (e) {
      this.erro = e.message
    } finally {
      this.fio = null
      this.ir({ fase: 'parada', id: null, t: 0 })
    }
  }
  // Soa como ao vivo: desconta o trim da entrada USB e acompanha o ganho, se
  // alguém mexeu nele depois de gravar
  async igualar(g) {
    const { mesa } = this
    const trim = CANAIS.map((c) => `/ch/${c}/preamp/rtntrim`), v = await mesa.conhecer(trim)
    return CANAIS.map((c, i) => 10 ** (((g.ganhos[i] === null ? 0 : (mesa.valores.get(ganhoDe(c)) - g.ganhos[i]) * 72) - (v.get(trim[i]) * 36 - 18)) / 20))
  }
  abrir(de) {
    const fio = this.som.tocarBanda(this.caminho(this.id, 'wav'), de, this.volumes, (a) => { if (this.fio === fio && a?.t !== undefined) this.ir({ t: a.t }) })
    this.fio = fio
    fio.fim.then((erro) => {
      if (this.fio !== fio) return // foi pausa
      if (erro) this.erro ||= erro.message
      this.fio = null
      this.acabar()
    })
    this.ir({ fase: 'tocando' })
  }
  pausar() {
    if (this.fase !== 'tocando') return
    const fio = this.fio
    this.fio = null
    fio.parar()
    this.ir({ fase: 'pausada' })
    this.saindo = fio.fim
  }
  async continuar() {
    if (this.fase !== 'pausada') return
    await this.saindo
    if (this.fase === 'pausada') this.abrir(this.t)
  }
  pular(seg) {
    const total = this.achar(this.id).segundos, t = Math.max(0, Math.min(total - 1, seg))
    if (this.fase === 'tocando') this.fio.mandar(`ir ${t}`)
    this.ir({ t })
  }
  microfones() { if (['tocando', 'pausada'].includes(this.fase)) this.acabar() }

  largar() {
    if (!this.semMicrofones) return this.fio?.parar()
    this.desistiu = true
    this.acabar?.()
  }
  apagar(id) {
    this.achar(id)
    if (this.id === id) throw new Error('Essa gravação está em uso.')
    for (const fim of ['wav', 'json']) rmSync(this.caminho(id, fim), { force: true })
    this.reler()
    this.ir({ resumo: null })
  }
  async fechar() {
    const fim = this.fio?.fim
    this.largar()
    await fim
  }

  visao() {
    const g = this.lista.find((x) => x.id === this.id)
    return {
      fase: this.fase, id: this.id, t: this.t, picos: this.picos, erro: this.erro, resumo: this.resumo, semMicrofones: this.semMicrofones, maximo: MAXIMO_SEG, total: g?.segundos ?? null,
      nomes: CANAIS.map((c, i) => this.mesa.valores.get(nomeDe(c)) || FONTES[i].id), lista: this.lista.slice(0, 20).map(({ id, em, musica, segundos }) => ({ id, em, musica, segundos })),
    }
  }
}
