// Mudança feita fora do Stryx Mesa: anota tudo, e avisa na hora quando é o
// ganho, porque ele muda o volume de todo mundo de uma vez. Dá pra voltar o
// ganho ou compensar nos volumes. O M-AIR Edit pode ficar aberto; só anota quando abre
// e fecha, pra ajudar a entender o histórico
import { EventEmitter } from 'node:events'
import { paraDb, paraNivel } from './protocolo.js'
import { bruto, real } from './regulagem.js'

const POR_FORA = 'Por fora'
const IMPORTA_DB = 1
const virgula = (x) => String(Math.round(x * 10) / 10).replace('.', ',')
const ganhoDe = (canal) => `/headamp/${String(canal).padStart(2, '0')}/gain`

export class Vigia extends EventEmitter {
  constructor({ mesa, historico, descrever, outroAberto, aCadaMs = 5000 }) {
    super()
    Object.assign(this, { mesa, historico, descrever, aberto: false })
    this.ganhos = new Map() // canal: { de, para } em dB
    mesa.on('porFora', (m) => this.mudou(m))
    if (!outroAberto) return
    const olhar = async () => {
      const a = await outroAberto()
      if (a === this.aberto) return
      this.aberto = a
      historico.registrar('M-AIR Edit', a ? 'abriu neste Mac' : 'fechou')
    }
    olhar()
    this.relogio = setInterval(olhar, aCadaMs)
  }

  mudou({ endereco, antes, v }) {
    const d = this.descrever(endereco)
    if (!d) return
    this.historico.mudou(POR_FORA, endereco, d.nome, d.texto(antes), d.texto(v))
    const canal = Number(/^\/headamp\/(\d\d)\/gain$/.exec(endereco)?.[1])
    if (!canal) return
    const g = this.ganhos.get(canal) || { de: real(endereco, antes) }
    g.para = real(endereco, v)
    if (Math.abs(g.para - g.de) < 0.05) this.ganhos.delete(canal)
    else this.ganhos.set(canal, g)
    this.emit('mudou')
  }

  // Quanto o ganho subiu (ou desceu) por fora, se ainda ninguém resolveu
  subiu(canal) {
    const g = this.ganhos.get(canal)
    return g && Math.abs(g.para - g.de) >= IMPORTA_DB ? g.para - g.de : 0
  }
  esquecer(canais) { for (const c of canais) this.ganhos.delete(c); this.emit('mudou') }

  async devolver(canais) {
    const lista = canais.filter((c) => this.ganhos.has(c)).map((c) => [c, this.ganhos.get(c).de])
    const falta = await this.mesa.aplicar(lista.map(([c, db]) => [ganhoDe(c), bruto(ganhoDe(c), db)]))
    if (falta.length) throw new Error('A mesa não aceitou o ganho. Tente de novo.')
    for (const [c, db] of lista) this.historico.registrar('Mac', `${this.descrever(ganhoDe(c)).nome}: voltou pra ${virgula(db)} dB`)
    this.esquecer(canais)
  }

  // Fica com o ganho novo e tira a diferença dos volumes, como a passagem de
  // som faz. Devolve onde não coube: fader não passa de +10
  async compensar(canais) {
    const lista = canais.filter((c) => this.ganhos.has(c)), naoCoube = []
    for (const c of lista) {
      const E = (x) => `/ch/${String(c).padStart(2, '0')}/${x}`, delta = this.ganhos.get(c).para - this.ganhos.get(c).de
      const volumes = [E('mix/fader'), ...Array.from({ length: 10 }, (_, i) => E(`mix/${String(i + 1).padStart(2, '0')}/level`))]
      const limites = [['gate/on', 'gate/thr'], ['dyn/on', 'dyn/thr']].map((p) => p.map(E))
      const antes = await this.mesa.conhecer([...volumes, ...limites.flat()])
      const pares = volumes.filter((e) => antes.get(e) > 0).map((e) => {
        const quer = paraDb(antes.get(e)) - delta
        if (quer > 10.3) naoCoube.push(this.descrever(e)?.nome || e)
        return [e, paraNivel(quer)]
      })
      for (const [liga, thr] of limites) if (antes.get(liga)) pares.push([thr, bruto(thr, Math.max(thr.includes('gate') ? -80 : -60, Math.min(0, real(thr, antes.get(thr)) + delta)))])
      const falta = await this.mesa.aplicar(pares)
      if (falta.length) {
        await this.mesa.aplicar(pares.map(([e]) => [e, antes.get(e)]))
        throw new Error('A mesa não aceitou tudo, então devolvi os volumes como estavam. Tente de novo.')
      }
      const nome = this.descrever(ganhoDe(c)).nome.replace(', ganho', '')
      this.historico.registrar('Mac', `${nome}: ganho mantido em ${virgula(this.ganhos.get(c).para)} dB, com os volumes ${delta > 0 ? 'abaixados' : 'aumentados'} em ${virgula(Math.abs(delta))} dB`)
      this.esquecer([c])
    }
    return naoCoube
  }

  visao() {
    const d = virgula
    return {
      ganhos: [...this.ganhos].filter(([c]) => this.subiu(c)).map(([canal, g]) => ({
        canal, nome: this.descrever(ganhoDe(canal)).nome.replace(', ganho', ''), de: d(g.de), para: d(g.para), dif: d(Math.abs(g.para - g.de)), subiu: g.para > g.de,
      })),
    }
  }
  fechar() { clearInterval(this.relogio) }
}
