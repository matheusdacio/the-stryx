// Passagem de som guiada: "agora só o bumbo". Grava o canal, propõe ganho,
// corte e compressor, deixa ouvir antes e depois, e só aplica com um clique.
// O volume de ninguém muda: mexeu no ganho, compensa no fader e nos envios
import { EventEmitter } from 'node:events'
import { BOM, TIPOS, ganhoCerto, medir, percentil, tipoPeloNome, trechoForte } from './analise.js'
import { FONTES, elo, paraDb, paraNivel } from './protocolo.js'
import { RAZOES, bruto, real } from './regulagem.js'

const SEGUNDOS = 20
const dois = (n) => String(n).padStart(2, '0')
const meio = (x) => Math.round(x * 2) / 2
const virgula = (x) => String(x).replace('.', ',')
const VARIAVEIS = ['dyn/on', 'dyn/thr', 'dyn/ratio', 'dyn/attack', 'dyn/release', 'dyn/mgain', 'preamp/hpon', 'preamp/hpf']

export class Passagem extends EventEmitter {
  constructor({ mesa, som, trechoSeg = 6, assentarMs = 250, avisosDe = () => [] }) {
    super()
    Object.assign(this, { mesa, som, trechoSeg, assentarMs, avisosDe })
    this.tipos = {} // canal: tipo escolhido na mão
    this.feitos = {}
    this.zerar()
  }

  zerar() { Object.assign(this, { fase: 'parada', canal: null, medida: null, proposta: null, erro: null, tocando: null }) }
  ir(mudanca) { Object.assign(this, mudanca); this.emit('mudou') }
  e(canal, campo) { return campo === 'gain' ? `/headamp/${dois(canal)}/gain` : `/ch/${dois(canal)}/${campo}` }
  nome(canal) { return this.mesa.valores.get(this.e(canal, 'config/name')) || `Canal ${canal}` }
  tipo(canal) { return this.tipos[canal] || tipoPeloNome(this.nome(canal)) }
  get ocupada() { return !['parada', 'proposta', 'pronta'].includes(this.fase) }

  conferir() {
    if (this.ocupada) throw new Error('Espere terminar o que está em andamento.')
    if (!this.mesa.pronta) throw new Error(this.mesa.motivo)
    if (!this.mesa.naRede) throw new Error('A passagem de som precisa da mesa na rede, pra conferir cada ajuste.')
    if (this.mesa.falas.size) throw new Error('Espere todos desligarem o Falar.')
  }

  async tentar(fazer, volta = 'parada') {
    try { await fazer() } catch (e) { this.ir({ fase: volta, tocando: null, erro: e.message === 'Parado.' ? null : e.message }) }
  }

  // ── Gravar e propor ───────────────────────────────────────────────
  async comecar(canal) {
    this.conferir()
    this.zerar()
    this.ir({ fase: 'esperando', canal })
    await this.tentar(async () => {
      const som = await this.som.gravar(canal, SEGUNDOS, { aoAndar: (l) => {
        if (l === 'indo') this.ir({ fase: 'gravando', desde: Date.now() })
        if (l === 'pedindo') this.ir({ fase: 'permissao' })
        if (l === 'esperando') this.ir({ fase: 'esperando' })
      } })
      this.ir({ fase: 'medindo' })
      await this.propor(canal, som)
    })
  }

  async propor(canal, som) {
    const { mesa } = this
    const E = (c) => this.e(canal, c)
    const tipo = TIPOS[this.tipo(canal)]
    const envios = Array.from({ length: 10 }, (_, i) => E(`mix/${dois(i + 1)}/level`))
    const antes = await mesa.conhecer(['gain', ...VARIAVEIS, 'gate/on', 'gate/thr', 'mix/on', 'mix/fader', 'preamp/rtntrim'].map(E).concat(envios))
    const R = (c) => real(E(c), antes.get(E(c)))
    const medida = medir(som)
    const itens = [], avisos = this.avisosDe(canal)

    // Ganho. Se mudar, tudo que vem depois compensa: os volumes ficam iguais
    const g = ganhoCerto(R('gain'), medida)
    const delta = g.ganho - R('gain')
    if (delta) {
      const compensa = [E('mix/fader'), ...envios].filter((e) => antes.get(e) > 0)
        .map((e) => [e, paraNivel(Math.min(10, paraDb(antes.get(e)) - delta))])
      const passa = [E('mix/fader'), ...envios].map((e, i) => [i, antes.get(e) > 0 ? paraDb(antes.get(e)) - delta - 10 : 0]).filter(([, x]) => x > 0.3)
      const semEspaco = passa.length > 0
      const onde = (i) => (i === 0 ? 'no PA' : i <= 6 ? `no retorno de ${mesa.valores.get(`/bus/${i}/config/name`) || i}` : `no efeito ${i - 6}`)
      if (semEspaco) avisos.push(`Se aplicar o ganho, estes faders batem no máximo e ${this.nome(canal)} fica mais baixo: ${passa.map(([i, x]) => `${onde(i)} (-${virgula(meio(x))} dB)`).join(', ')}. Se ele já estava alto demais, abaixe esses faders primeiro e grave de novo.`)
      itens.push({
        id: 'ganho', nome: 'Ganho', antes: `${virgula(meio(R('gain')))} dB`, depois: `${virgula(g.ganho)} dB`,
        porque: `${g.porque} O volume no PA e nos retornos é compensado${semEspaco ? ', menos onde o fader já está no máximo' : ' e fica igual'}.`,
        pares: [[E('gain'), bruto(E('gain'), g.ganho)], ...compensa,
          ...(antes.get(E('gate/on')) ? [[E('gate/thr'), bruto(E('gate/thr'), Math.min(0, R('gate/thr') + delta))]] : [])],
      })
    }
    this.base = { canal, antes, delta, som: trechoForte(som, this.trechoSeg), trim: antes.get(E('preamp/rtntrim')) * 36 - 18, novo: {} }
    if (g.repetir) {
      return this.ir({ fase: 'proposta', medida, proposta: { itens, repetir: true, avisos } })
    }
    if (medida.tocando < 0.4) avisos.push('Teve pouco som na gravação. Se der, grave de novo tocando o tempo todo.')

    // Corte de graves
    const ligado = antes.get(E('preamp/hpon')), hpf = R('preamp/hpf')
    if (!ligado || Math.abs(Math.log2(hpf / tipo.corte)) > 0.45) {
      Object.assign(this.base.novo, { 'preamp/hpon': 1, 'preamp/hpf': bruto(E('preamp/hpf'), tipo.corte) })
      itens.push({ id: 'corte', nome: 'Corte de graves', antes: ligado ? `${Math.round(hpf)} Hz` : 'desligado', depois: `${tipo.corte} Hz`,
        porque: `Tira ronco e vazamento abaixo do que ${tipo.nome.toLowerCase()} usa.`, pares: [[E('preamp/hpon'), 1], [E('preamp/hpf'), bruto(E('preamp/hpf'), tipo.corte)]] })
    }

    // Compressor, medido na própria mesa com o canal mudo
    if (tipo.alvo) {
      this.ir({ fase: 'compressor', medida })
      const c = await this.medirCompressor(canal, tipo, medida.forte + delta)
      if (c) {
        Object.assign(this.base.novo, c.novo)
        itens.push({ id: 'compressor', nome: 'Compressor',
          antes: antes.get(E('dyn/on')) ? `aperta ${virgula(meio(c.antes.forte))} dB nas fortes` : 'desligado', depois: `aperta ${virgula(meio(c.depois.forte))} dB nas fortes`,
          porque: `Medido na mesa, com o volume igualado. ${c.motivo}`,
          detalhe: `threshold ${virgula(meio(real(E('dyn/thr'), c.novo['dyn/thr'])))} dB · ${virgula(tipo.razao)}:1 · ataque ${tipo.ataque} ms · release ${tipo.volta} ms · saída +${virgula(meio(real(E('dyn/mgain'), c.novo['dyn/mgain'])))} dB`,
          pares: Object.entries(c.novo).map(([k, v]) => [E(k), v]) })
      }
    }
    this.ir({ fase: 'proposta', medida, proposta: { itens, avisos } })
  }

  // Som de volta pelo canal: entra depois do pré, então leva o ganho novo
  volta() {
    const k = 10 ** ((this.base.delta - this.base.trim) / 20)
    return this.base.som.map((x) => x * k)
  }

  async medirCompressor(canal, tipo, forte) {
    const { mesa, base } = this
    const E = (c) => this.e(canal, c)
    const som = this.volta()
    const usados = ['mix/on', 'preamp/rtnsw', ...VARIAVEIS.slice(0, 6)].map(E)
    return mesa.emprestar(usados, async (antes) => {
      const por = async (pares) => {
        const f = await mesa.aplicar(pares)
        if (f.length) throw new Error('A mesa não aceitou um ajuste do compressor.')
      }
      const aperto = async () => {
        await new Promise((ok) => setTimeout(ok, this.assentarMs))
        const [q] = await Promise.all([mesa.medidor(6, this.trechoSeg * 1000), this.som.tocar([canal], som)])
        const v = q.map((x) => -x[15 + canal])
        if (v.length < 10) throw new Error('A mesa não mandou o medidor do compressor.')
        return { medio: percentil(v, 50), forte: percentil(v, 90) }
      }
      const thr = (db) => bruto(E('dyn/thr'), Math.max(-60, Math.min(0, meio(db))))
      await por([[E('mix/on'), 0], [E('preamp/rtnsw'), 1]])
      const ligado = antes.get(E('dyn/on'))
      // O antigo, no ganho novo: o threshold acompanha pra comparar igual
      if (ligado && base.delta) await por([[E('dyn/thr'), thr(real(E('dyn/thr'), antes.get(E('dyn/thr'))) + base.delta)]])
      const antigo = ligado ? await aperto() : { medio: 0, forte: 0 }
      const volta = real(E('dyn/release'), antes.get(E('dyn/release')))
      const voltaBoa = volta > tipo.volta / 2.5 && volta < tipo.volta * 3
      if (ligado && voltaBoa && Math.abs(antigo.forte - tipo.alvo) <= 2) return null // já está bom

      const razao = RAZOES.indexOf(tipo.razao), folga = 1 - 1 / tipo.razao
      let t = meio(forte - 3 - tipo.alvo / folga), novo
      await por([[E('dyn/on'), 1], [E('dyn/ratio'), razao], [E('dyn/attack'), bruto(E('dyn/attack'), tipo.ataque)], [E('dyn/release'), bruto(E('dyn/release'), tipo.volta)]])
      for (let i = 0; i < 4; i++) {
        await por([[E('dyn/thr'), thr(t)]])
        novo = await aperto()
        const erro = novo.forte - tipo.alvo
        if (Math.abs(erro) <= 1 || i === 3) break
        t = Math.max(-60, Math.min(0, t + meio(erro / folga)))
      }
      const saida = Math.max(0, Math.min(24, meio((ligado ? real(E('dyn/mgain'), antes.get(E('dyn/mgain'))) : 0) - antigo.medio + novo.medio)))
      return {
        antes: antigo, depois: novo,
        motivo: !ligado ? 'Segura as notas mais fortes sem achatar o resto.' : !voltaBoa ? `O release de ${Math.round(volta)} ms não combina com ${tipo.nome.toLowerCase()}.`
          : antigo.forte > tipo.alvo ? 'Estava apertando demais.' : 'Quase não estava agindo.',
        novo: { 'dyn/on': 1, 'dyn/thr': thr(t), 'dyn/ratio': razao, 'dyn/attack': bruto(E('dyn/attack'), tipo.ataque),
          'dyn/release': bruto(E('dyn/release'), tipo.volta), 'dyn/mgain': bruto(E('dyn/mgain'), saida) },
      }
    })
  }

  // ── Comparar, aplicar, desfazer ───────────────────────────────────
  async ouvir(qual) {
    this.conferir()
    if (!this.base) throw new Error('Grave o canal primeiro.')
    const volta = this.fase
    const { canal, antes, delta, novo } = this.base
    const E = (c) => this.e(canal, c)
    this.ir({ fase: 'ouvindo', tocando: qual, erro: null })
    await this.tentar(async () => {
      const velho = Object.fromEntries(VARIAVEIS.map((c) => [c, antes.get(E(c))]))
      velho['dyn/thr'] = bruto(E('dyn/thr'), Math.max(-60, Math.min(0, real(E('dyn/thr'), velho['dyn/thr']) + delta)))
      const alvo = qual === 'depois' ? { ...velho, ...novo } : velho
      // Antes de aplicar o ganho, o canal ainda está sem a compensação
      const jaAplicou = this.feitos[canal]?.ganho
      const som = this.volta().map((x) => x * (jaAplicou ? 1 : 10 ** (-delta / 20)))
      if (!jaAplicou) alvo['dyn/thr'] = bruto(E('dyn/thr'), Math.max(-60, Math.min(0, real(E('dyn/thr'), alvo['dyn/thr']) - delta)))
      await this.mesa.emprestar([...VARIAVEIS, 'preamp/rtnsw'].map(E), async () => {
        await this.mesa.aplicar([...Object.entries(alvo).map(([c, v]) => [E(c), v]), [E('preamp/rtnsw'), 1]])
        await this.som.tocar([canal], som)
      })
      this.ir({ fase: volta, tocando: null })
    }, volta)
  }

  async aplicar(quais) {
    this.conferir()
    if (this.fase !== 'proposta') throw new Error('Não tem nada pra aplicar.')
    const { canal, antes, delta } = this.base
    const E = (c) => this.e(canal, c)
    const itens = this.proposta.itens.filter((i) => quais.includes(i.id))
    if (!itens.length) throw new Error('Marque pelo menos um ajuste.')
    const temGanho = itens.some((i) => i.id === 'ganho'), temComp = itens.some((i) => i.id === 'compressor')
    let pares = itens.flatMap((i) => i.pares)
    // O threshold vale pro ganho em que foi medido
    if (delta && temComp && !temGanho) {
      pares = pares.map(([e, v]) => (e === E('dyn/thr') ? [e, bruto(e, Math.max(-60, Math.min(0, real(e, v) - delta)))] : [e, v]))
    } else if (delta && temGanho && !temComp && antes.get(E('dyn/on'))) {
      pares.push([E('dyn/thr'), bruto(E('dyn/thr'), Math.max(-60, Math.min(0, real(E('dyn/thr'), antes.get(E('dyn/thr'))) + delta)))])
    }
    // Subindo o ganho, primeiro abaixa o resto; descendo, o contrário
    const doGanho = (e) => e === E('gain')
    pares.sort((a, b) => (doGanho(a[0]) - doGanho(b[0])) * (delta > 0 ? 1 : -1))
    this.ir({ fase: 'aplicando', erro: null })
    await this.tentar(async () => {
      const falta = await this.mesa.aplicar(pares)
      if (falta.length) {
        await this.mesa.aplicar(pares.map(([e]) => [e, antes.get(e)]))
        throw new Error('A mesa não aceitou tudo, então devolvi o canal como estava.')
      }
      this.feitos[canal] = {
        nome: this.nome(canal), em: Date.now(), ganho: temGanho, itens: itens.map((i) => `${i.nome}: ${i.antes} → ${i.depois}`),
        antes: pares.map(([e]) => [e, antes.get(e)]),
      }
      this.ir({ fase: 'pronta' })
      this.emit('feito', { canal, ganho: temGanho, texto: `Passagem de som em ${this.nome(canal)}. ${this.feitos[canal].itens.join('; ')}` })
    }, 'proposta')
  }

  async desfazer(canal) {
    this.conferir()
    const f = this.feitos[canal]
    if (!f) throw new Error('Esse canal não foi mudado aqui.')
    this.ir({ fase: 'aplicando', erro: null })
    await this.tentar(async () => {
      if ((await this.mesa.aplicar(f.antes)).length) throw new Error('A mesa não aceitou tudo. Tente de novo.')
      delete this.feitos[canal]
      this.zerar()
      this.emit('feito', { canal, texto: `Passagem de som desfeita em ${f.nome}` })
    })
  }

  parar() { this.som.parar() }

  visao() {
    return {
      fase: this.fase, canal: this.canal, nome: this.canal && this.nome(this.canal), segundos: SEGUNDOS, desde: this.desde, erro: this.erro, tocando: this.tocando,
      pico: this.medida && Math.round(this.medida.forte), bom: [Math.ceil(BOM[0]), Math.floor(BOM[1])], avisos: this.proposta?.avisos || [], repetir: Boolean(this.proposta?.repetir),
      itens: this.proposta?.itens.map(({ id, nome, antes, depois, porque, detalhe }) => ({ id, nome, antes, depois, porque, detalhe })) || [],
      tipos: Object.entries(TIPOS).map(([id, t]) => [id, t.nome]),
      // Em par, o segundo canal acompanha o primeiro
      canais: FONTES.filter((f) => f.id.startsWith('ch')).map((_, i) => ({ n: i + 1, nome: this.nome(i + 1), tipo: this.tipo(i + 1), feito: this.feitos[i + 1]?.itens || null, par: Boolean(this.mesa.valores.get(elo(i + 1))) }))
        .filter((c) => c.n % 2 || !this.mesa.valores.get(elo(c.n - 1))),
    }
  }
}
