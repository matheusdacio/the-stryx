// O que mudou, quando e por quem. Fica num arquivo no Mac, uma linha por
// mudança; arrastar um fader vira uma linha só
import { EventEmitter } from 'node:events'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const GUARDAR = 2000
const MUITAS = 12 // de uma vez: é uma cena carregada, não alguém mexendo
const DEMAIS_MS = 20000 // alguém mexendo sem parar: anota mesmo assim

export class Historico extends EventEmitter {
  constructor({ pasta, juntarMs = 3000 }) {
    super()
    this.arquivo = join(pasta, 'historico.jsonl')
    this.juntarMs = juntarMs
    this.juntando = new Map()
    this.linhas = []
    this.versao = Date.now()
    let texto = ''
    try { texto = readFileSync(this.arquivo, 'utf8') } catch { /* primeira vez */ }
    const todas = texto.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
    this.linhas = todas.slice(-GUARDAR)
    if (todas.length > GUARDAR) writeFileSync(this.arquivo, this.linhas.map((l) => `${JSON.stringify(l)}\n`).join(''))
  }

  registrar(quem, oque) {
    const l = { em: Date.now(), quem, oque }
    this.linhas.push(l)
    if (this.linhas.length > GUARDAR) this.linhas.shift()
    // Disco cheio ou pasta apagada não pode parar o show
    try { appendFileSync(this.arquivo, `${JSON.stringify(l)}\n`) } catch { /* fica só na memória */ }
    this.versao++
    this.emit('mudou')
  }

  // de e para já em texto. Espera parar de mexer pra anotar
  mudou(quem, chave, nome, de, para) {
    if (!this.juntando.size) this.desde = Date.now()
    const k = `${quem}|${chave}`
    this.juntando.set(k, { ...(this.juntando.get(k) || { quem, nome, de }), para })
    if (Date.now() - this.desde > DEMAIS_MS) return this.anotar()
    clearTimeout(this.espera)
    this.espera = setTimeout(() => this.anotar(), this.juntarMs)
  }
  anotar() {
    clearTimeout(this.espera)
    const lista = [...this.juntando.values()].filter((j) => j.de !== j.para)
    this.juntando.clear()
    for (const quem of new Set(lista.map((j) => j.quem))) {
      const dele = lista.filter((j) => j.quem === quem)
      if (dele.length > MUITAS) this.registrar(quem, `${dele.length} ajustes mudaram de uma vez`)
      else for (const j of dele) this.registrar(quem, `${j.nome}: ${j.de} → ${j.para}`)
    }
  }
}
