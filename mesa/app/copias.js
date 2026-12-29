// Devolve a mesa a uma cópia guardada. Mostra antes o que está diferente,
// por grupo, e só mexe no que foi marcado. Não toca em phantom, Main, nomes,
// EQ dos canais nem efeitos: pra isso existe a cena do M-AIR Edit
import { EventEmitter } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { igual } from './mesa.js'
import { nomeDoGrupo } from './nomes.js'
import { COMPLETO, FONTES, PARES, RETORNOS, elo, podeGravar } from './protocolo.js'

const ARQUIVO = /^mesa-(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)\.json$/
const MOSTRAR = 30
const ORDEM = ['som', 'pa', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'efeitos', 'eq']

export class Copias extends EventEmitter {
  constructor({ mesa, banda, pasta, descrever }) {
    super()
    Object.assign(this, { mesa, banda, descrever, pasta: join(pasta, 'leituras'), fase: 'parada', nome: null, difs: [], erro: null, aviso: null, antes: null, versao: 0 })
    mesa.on('copia', () => { this.versao++; this.emit('mudou') })
  }

  ir(m) { Object.assign(this, m); this.emit('mudou') }
  get ocupada() { return ['comparando', 'devolvendo'].includes(this.fase) }
  conferir() {
    if (this.ocupada) throw new Error('Espere terminar o que está em andamento.')
    if (!this.mesa.pronta) throw new Error(this.mesa.motivo)
    if (!this.mesa.naRede) throw new Error('Isso precisa da mesa na rede, pra conferir cada ajuste.')
    if (this.mesa.falas.size) throw new Error('Espere todos desligarem o Falar.')
  }

  lista() {
    return readdirSync(this.pasta).map((nome) => [nome, ARQUIVO.exec(nome)]).filter(([, m]) => m)
      .map(([nome, m]) => ({ nome, em: `${m[1]}T${m[2]}:${m[3]}:${m[4]}` })).sort((a, b) => b.em.localeCompare(a.em)).slice(0, MOSTRAR)
  }

  // Endereço não diz de quem é o canal: se a ordem mudou, devolver bagunça tudo
  mesmaMontagem(valores) {
    const v = this.mesa.valores
    const nomes = [...FONTES.map((f) => `${f.base}/config/name`), ...RETORNOS.map((r) => `/bus/${r}/config/name`)]
    const outro = nomes.find((e) => e in valores && valores[e] !== v.get(e))
    if (outro) throw new Error(`Nessa cópia os canais estavam em outra ordem ou com outro nome: onde hoje é "${v.get(outro)}", era "${valores[outro]}". Escolha uma mais nova.`)
    if (PARES.some((n) => elo(n) in valores && valores[elo(n)] !== v.get(elo(n)))) throw new Error('Nessa cópia os canais em par eram outros. Escolha uma mais nova.')
  }

  async comparar(nome) {
    this.conferir()
    if (!ARQUIVO.test(String(nome))) throw new Error('Não conheço essa cópia.')
    const { valores } = JSON.parse(readFileSync(join(this.pasta, nome), 'utf8'))
    this.mesmaMontagem(valores)
    this.ir({ fase: 'comparando', nome, difs: [], erro: null, aviso: null })
    try {
      const lista = COMPLETO.filter((e) => e in valores && this.mesa.principal(e) === e && this.descrever(e))
      const agora = await this.mesa.conhecer(lista, true)
      this.ir({ fase: 'comparada', difs: lista.filter((e) => !igual(e, agora.get(e), valores[e])).map((e) => ({ endereco: e, agora: agora.get(e), era: valores[e], ...this.descrever(e) })) })
    } catch (e) { this.ir({ fase: 'parada', erro: e.message }) }
  }

  // Primeiro o que desce, depois os ajustes técnicos, e só então o que sobe,
  // devagar: em nenhum momento o som pula pra cima
  async levar(pares) {
    const { mesa } = this
    const falta = [], agora = (e) => mesa.valores.get(e) ?? 0
    const faders = pares.filter(([e]) => podeGravar(e)), sobem = faders.filter(([e, v]) => v > agora(e))
    falta.push(...await mesa.aplicar(faders.filter((p) => !sobem.includes(p))))
    falta.push(...await mesa.aplicar(pares.filter((p) => !faders.includes(p)).sort((a, b) => a[0].endsWith('/eq/on') - b[0].endsWith('/eq/on'))))
    for (const [e, v] of sobem) mesa.levar(e, v)
    for (let i = 0; i < 300 && sobem.some(([e]) => mesa.alvos.has(e)); i++) await new Promise((ok) => setTimeout(ok, 50))
    falta.push(...await mesa.aplicar(sobem))
    return falta
  }

  async mexer(pares, aviso, antes) {
    this.ir({ fase: 'devolvendo', erro: null, aviso: null })
    try {
      const falta = await this.levar(pares)
      this.ir({ fase: 'parada', difs: [], antes, aviso: falta.length ? null : aviso, erro: falta.length ? `A mesa não aceitou ${falta.length} ajuste(s): ${falta.slice(0, 3).map((e) => this.descrever(e).nome).join('; ')}. Compare de novo.` : null })
      this.emit('feito', { texto: aviso, canais: pares.map(([e]) => Number(/^\/headamp\/(\d\d)/.exec(e)?.[1])).filter(Boolean) })
    } catch (e) { this.ir({ fase: 'parada', difs: [], antes, erro: e.message }) }
  }
  async devolver(grupos) {
    this.conferir()
    const lista = this.fase === 'comparada' ? this.difs.filter((d) => grupos.includes(d.grupo)) : []
    if (!lista.length) throw new Error('Marque pelo menos um grupo.')
    const nomes = ORDEM.filter((g) => lista.some((d) => d.grupo === g)).map((g) => nomeDoGrupo(this.banda, g))
    const [, dia, h, m] = ARQUIVO.exec(this.nome)
    await this.mexer(lista.map((d) => [d.endereco, d.era]), `Devolvi ${lista.length} ajuste(s) da cópia de ${dia.slice(8)}/${dia.slice(5, 7)}, ${h}:${m}: ${nomes.join(', ')}.`,
      lista.map((d) => [d.endereco, this.mesa.valores.get(d.endereco)]))
  }
  async desfazer() {
    this.conferir()
    if (!this.antes) throw new Error('Nada pra desfazer aqui.')
    await this.mexer(this.antes, `Desfeito: ${this.antes.length} ajuste(s) voltaram a como estavam antes da cópia.`, null)
  }
  largar() { if (!this.ocupada) this.ir({ fase: 'parada', nome: null, difs: [], erro: null, aviso: null }) }

  visao() {
    return {
      fase: this.fase, nome: this.nome, erro: this.erro, aviso: this.aviso, desfaz: Boolean(this.antes), versao: this.versao, guardando: this.mesa.copiando > 0,
      grupos: ORDEM.filter((g) => this.difs.some((d) => d.grupo === g)).map((g) => ({
        id: g, nome: nomeDoGrupo(this.banda, g), itens: this.difs.filter((d) => d.grupo === g).map((d) => `${d.nome}: ${d.texto(d.agora)} → ${d.texto(d.era)}`),
      })),
    }
  }
}
