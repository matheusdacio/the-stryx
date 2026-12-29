// Mudança feita fora do Stryx Mesa: anota tudo, e avisa na hora quando é o
// ganho, porque ele muda o volume de todo mundo de uma vez. Também avisa
// quando o M-AIR Edit está aberto neste Mac
import { EventEmitter } from 'node:events'
import { bruto, real } from './regulagem.js'

const POR_FORA = 'Por fora'
const IMPORTA_DB = 1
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
      this.emit('mudou')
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
    for (const [c, db] of lista) this.historico.registrar('Mac', `${this.descrever(ganhoDe(c)).nome}: voltou pra ${String(Math.round(db * 10) / 10).replace('.', ',')} dB`)
    this.esquecer(canais)
  }

  visao() {
    const d = (x) => String(Math.round(x * 10) / 10).replace('.', ',')
    return {
      aberto: this.aberto,
      ganhos: [...this.ganhos].filter(([c]) => this.subiu(c)).map(([canal, g]) => ({
        canal, nome: this.descrever(ganhoDe(canal)).nome.replace(', ganho', ''), de: d(g.de), para: d(g.para), dif: d(Math.abs(g.para - g.de)), subiu: g.para > g.de,
      })),
    }
  }
  fechar() { clearInterval(this.relogio) }
}
