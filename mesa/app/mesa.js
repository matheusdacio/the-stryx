// Estado da mesa e tudo que muda nela. Regras que valem sempre:
//  • ligar o programa não manda nada pra mesa
//  • sem uma leitura completa nesta sessão, ninguém muda nada
//  • só vai pra mesa o que alguém mexeu, dentro da lista fechada
//  • a leitura é pela rede (só perguntas) e a gravação é pela USB
import dgram from 'node:dgram'
import { EventEmitter } from 'node:events'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import {
  COMPLETO, ESSENCIAIS, FONTES, PORTA, RETORNOS, abrir, abrirMedidor, doisLados, elo, envio, faderDoCanal, montar, paraDb, paraNivel,
  podeGravar, pontoDoEnvio,
} from './protocolo.js'
import { inteiro, podeRegular, textoDe } from './regulagem.js'

const PASSO_MS = 50
const SUBIDA_DB_POR_SEG = 12 // descer é na hora; subir é suave, pra não assustar o ouvido
const PISO_DA_SUBIDA = -30 // abaixo disso não se ouve: pula direto
const FALA_SOLTA_MS = 2000
// Em canais em par, uma rajada faz a mesa oscilar entre o valor velho e o novo
// por segundos (medido em 28/12/2026: some a partir de 60 ms)
const INTERVALO_DO_PAR_MS = 80
// Muita pergunta de uma vez deixa a mesa lenta: ela para de responder e demora
// a aplicar o que vem da USB (medido em 29/12: até 1,7 s). Com 3 a cada 40 ms
// ela segue normal. Só a primeira leitura, com ninguém mexendo ainda, é rápida
const CALMA = { porVez: 3, pausaMs: 40 }
const VEZ_DE_QUEM_MEXE_MS = 600
// Quanto esperar antes de cada conferência, em vezes de conferirMs
const ESPERAS = [1, 1, 2, 4, 8]
const ANTES_DO_FADER = 3 // ponto do envio: até 3 vem antes do fader

export const igual = (endereco, a, b) => a === b || Math.abs(a - b) <= (inteiro(endereco) ? 0 : 0.007)

export function proximoPasso(atual, alvo, ms = PASSO_MS) {
  if (alvo <= atual) return alvo
  const teto = Math.max(paraDb(atual) + (SUBIDA_DB_POR_SEG * ms) / 1000, PISO_DA_SUBIDA)
  return Math.min(alvo, paraNivel(teto))
}

// A MR-18 não responde ao chamado geral da rede (testado em 28/12/2026), só a
// pergunta direta. Então pergunta a cada endereço da rede do Mac
export function alvosDaRede(redes = networkInterfaces()) {
  const hosts = new Set(['192.168.1.1']) // a mesa no Wi-Fi dela mesma
  const numero = (ip) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0)
  for (const r of Object.values(redes).flat()) {
    if (!r || r.family !== 'IPv4' || r.internal) continue
    const tamanho = 2 ** 32 - numero(r.netmask)
    if (tamanho > 1024 || tamanho < 4) continue // rede grande demais não é a do roteador; ponto a ponto é VPN
    const base = Math.floor(numero(r.address) / tamanho) * tamanho
    for (let n = base + 1; n < base + tamanho - 1; n++) {
      const ip = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
      if (ip !== r.address) hosts.add(ip)
    }
  }
  return [...hosts].map((host) => ({ host, porta: PORTA }))
}

export class Mesa extends EventEmitter {
  constructor({ usb, pasta, alvos, conferirMs = 500, calma = CALMA }) {
    super()
    this.usb = usb
    this.pasta = pasta
    this.alvosFixos = alvos
    this.conferirMs = conferirMs
    this.calma = calma
    this.ultimaEscrita = 0
    this.vezDaCopia = 0
    this.copiando = 0
    this.valores = new Map()
    this.comeco = new Map() // como a mesa estava na primeira leitura da sessão
    this.mudados = new Set() // o que este programa já mudou
    this.alvos = new Map() // para onde cada fader está indo
    this.escritoEm = new Map()
    this.fila = [] // o que vai pros canais em par, com intervalo
    this.conferencias = new Map()
    this.decidindo = new Map() // gravando e conferindo agora: resposta atrasada não conta
    this.coletas = new Set()
    this.lidaEm = null
    this.modelo = null
    this.endereco = null
    this.ouvidaEm = 0
    this.falas = new Map() // quem: { canal, salvo, vistaEm, nome }. Cada um com o seu microfone
    this.arquivoDaFala = join(pasta, 'fala-em-aberto.json')
    this.arquivoDoEmprestimo = join(pasta, 'regulagem-em-aberto.json')
    this.emprestados = null
    mkdirSync(join(pasta, 'leituras'), { recursive: true })

    this.rede = dgram.createSocket('udp4')
    this.rede.on('error', () => {})
    this.rede.on('message', (m, de) => this.receber(m, de))
    this.rede.bind(0, () => this.procurar())

    usb.on('mudou', (ligada) => {
      if (ligada) this.soltar() // o cabo voltou no meio de uma fala
      this.emit('mudou')
    })
    usb.on('fader', ({ endereco, valor }) => this.avisoDaUsb(endereco, valor))

    this.relogios = [
      setInterval(() => this.andar(), PASSO_MS),
      setInterval(() => this.procurar(), 3000),
      setInterval(() => { if (this.naRede) this.perguntar('/xremote') }, 7000),
    ]
  }

  get naRede() { return Boolean(this.endereco) && Date.now() - this.ouvidaEm < 10000 }
  get pronta() { return Boolean(this.lidaEm) && this.usb.ligada }
  get motivo() {
    if (!this.lidaEm) return 'A mesa ainda não foi lida hoje.'
    if (!this.usb.ligada) return 'O cabo USB da mesa está solto.'
    return null
  }

  // ── Canais em par: um ajuste só, dois lados ───────────────────────
  lados(endereco) {
    const l = doisLados(endereco)
    if (!l) return [endereco]
    return this.valores.get(elo(Number(l[0].split('/')[2]))) ? l : [endereco]
  }
  principal(endereco) { return this.lados(endereco)[0] }
  emPar(endereco) { return this.lados(endereco).length > 1 }
  comPares(enderecos) { return [...new Set(enderecos.flatMap((e) => this.lados(e)))] }

  escrever(endereco, texto) {
    if (!this.usb.ligada) return false
    this.ultimaEscrita = Date.now()
    if (!this.emPar(endereco)) return this.usb.enviar(texto)
    // Só o valor mais novo de cada ajuste interessa
    this.fila = this.fila.filter((f) => f.endereco !== endereco)
    this.fila.push({ endereco, texto })
    this.escoar()
    return true
  }
  escoar() {
    if (this.escoando || !this.fila.length) return
    this.usb.enviar(this.fila.shift().texto)
    this.escoando = setTimeout(() => { this.escoando = null; this.escoar() }, INTERVALO_DO_PAR_MS)
  }

  // ── Rede: só perguntas ────────────────────────────────────────────
  perguntar(endereco, destino = this.endereco) {
    if (!destino) return
    this.rede.send(montar(endereco), destino.porta, destino.host, () => {})
  }

  procurar() {
    if (this.naRede) {
      this.perguntar('/xinfo')
      if (!this.lidaEm) this.ler()
      return
    }
    if (this.endereco) { this.endereco = null; this.emit('mudou') }
    for (const a of this.alvosFixos || alvosDaRede()) this.perguntar('/xinfo', a)
  }

  receber(buf, de) {
    const medidor = abrirMedidor(buf)
    if (medidor) {
      if (de.address === this.endereco?.host) this.ouvidaEm = Date.now()
      this.emit(medidor.endereco, medidor.valores)
      return
    }
    const m = abrir(buf)
    if (!m || !m.valores.length) return
    if (m.endereco === '/xinfo') {
      if (!/^(MR18|XR18|X18)$/i.test(String(m.valores[2]))) return // as menores têm menos retornos
      const nova = !this.endereco
      if (nova) this.endereco = { host: de.address, porta: de.port }
      else if (de.address !== this.endereco.host) return
      this.ouvidaEm = Date.now()
      this.modelo = { nome: m.valores[1], modelo: m.valores[2], versao: m.valores[3] }
      if (nova) { this.perguntar('/xremote'); this.ler(); this.emit('mudou') }
      return
    }
    if (!this.endereco || de.address !== this.endereco.host) return
    this.ouvidaEm = Date.now()
    const [v] = m.valores
    for (const c of this.coletas) if (c.falta.delete(m.endereco)) c.lidos.set(m.endereco, v)
    // Resposta ou aviso, tanto faz: se mudou por fora, a tela precisa saber
    if (this.lidaEm) this.novidade(m.endereco, v)
  }

  // Mudou por fora (M-AIR Edit, outro aparelho) ou é a conferência do que
  // acabamos de gravar
  novidade(endereco, v) {
    if (!this.valores.has(endereco)) return
    const p = this.principal(endereco)
    if (this.alvos.has(p) || Date.now() - (this.escritoEm.get(p) || 0) < 400) return
    if (this.falaDe(p) || this.conferencias.has(p) || this.decidindo.has(p)) return // a conferência decide
    const antes = this.valores.get(endereco)
    if (antes === v) return
    this.valores.set(endereco, v)
    // Em par, os dois lados mudam juntos: conta uma vez só
    if (endereco === p && !igual(endereco, antes, v)) this.emit('porFora', { endereco, antes, v })
    this.emit('mudou')
  }

  avisoDaUsb(endereco, v) {
    if (this.naRede || !this.lidaEm) return // a rede conta melhor
    const antes = this.valores.get(endereco)
    if (antes !== undefined && Math.abs(antes - v) > 0.012) this.novidade(endereco, v)
  }

  // Com calma: poucas por vez, e espera enquanto alguém mexe na mesa
  async consultar(enderecos, passes = 25, calma = false, seguir = () => true) {
    const porVez = calma ? this.calma.porVez : 24
    const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms))
    const c = { falta: new Set(enderecos), lidos: new Map() }
    this.coletas.add(c)
    try {
      for (let p = 0; p < passes && c.falta.size && this.endereco; p++) {
        const lista = [...c.falta]
        for (let i = 0; i < lista.length && this.endereco && seguir(); i += porVez) {
          while (calma && this.endereco && Date.now() - this.ultimaEscrita < VEZ_DE_QUEM_MEXE_MS) await dormir(50)
          const lote = lista.slice(i, i + porVez)
          const inicio = Date.now()
          lote.forEach((e) => this.perguntar(e))
          // O Wi-Fi às vezes trava por uns segundos: aí espera mais, em vez de desistir
          for (let t = 0; t < (Date.now() - this.ouvidaEm > 400 ? 50 : 12) && lote.some((e) => c.falta.has(e)); t++) await dormir(10)
          if (calma) await dormir(Math.max(0, this.calma.pausaMs - (Date.now() - inicio)))
        }
      }
    } finally {
      this.coletas.delete(c)
    }
    return c
  }

  // Leitura do estado inteiro. Só vale completa
  ler() {
    if (this.lendo) return this.lendo
    this.vezDaCopia++ // a cópia em andamento para: seriam duas leituras juntas
    this.lendo = (async () => {
      this.emit('mudou')
      const { lidos, falta } = await this.consultar(ESSENCIAIS, 25, Boolean(this.lidaEm))
      if (falta.size) return false
      for (const [e, v] of lidos) {
        if (this.falaDe(this.principal(e)) || this.alvos.has(this.principal(e))) continue
        this.valores.set(e, v)
      }
      if (!this.comeco.size) this.comeco = new Map(this.valores)
      this.lidaEm = Date.now()
      this.guardarCopia()
      return true
    })().finally(() => { this.lendo = null; this.emit('mudou') })
    return this.lendo
  }

  async guardarCopia() {
    const vez = ++this.vezDaCopia
    this.copiando++
    const { lidos, falta } = await this.consultar(COMPLETO, 12, true, () => vez === this.vezDaCopia).finally(() => { this.copiando--; this.emit('mudou') })
    if (!lidos.size || !this.endereco || vez !== this.vezDaCopia) return
    const nome = new Date().toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')
    writeFileSync(join(this.pasta, 'leituras', `mesa-${nome}.json`),
      JSON.stringify({ mesa: this.modelo, semResposta: [...falta], valores: Object.fromEntries(lidos) }, null, 1))
    this.copia = lidos
    this.emit('copia')
  }

  // ── USB: gravar ───────────────────────────────────────────────────
  gravar(endereco, v, tecnico = false, conferir = true) {
    if (!podeGravar(endereco) && !(tecnico && podeRegular(endereco))) throw new Error(`Não mudo ${endereco}`)
    const e = this.principal(endereco)
    if (!this.pronta || !this.escrever(e, textoDe(e, v))) return false
    for (const lado of this.lados(e)) this.valores.set(lado, v)
    this.mudados.add(e)
    this.escritoEm.set(e, Date.now())
    if (conferir) this.conferirDepois(e, v)
    else { clearTimeout(this.conferencias.get(e)); this.conferencias.delete(e) }
    return true
  }

  async decidir(enderecos, fazer) {
    for (const e of enderecos) this.decidindo.set(e, (this.decidindo.get(e) || 0) + 1)
    try { return await fazer() } finally {
      for (const e of enderecos) { const n = this.decidindo.get(e) - 1; if (n) this.decidindo.set(e, n); else this.decidindo.delete(e) }
    }
  }

  // Pergunta de volta se a mesa aplicou. Se não aplicou, manda de novo, com
  // esperas cada vez maiores: ocupada, ela aplica atrasado
  conferirDepois(endereco, queria, tentativa = 1) {
    clearTimeout(this.conferencias.get(endereco))
    this.conferencias.set(endereco, setTimeout(async () => {
      this.conferencias.delete(endereco)
      if (!this.naRede || this.alvos.has(endereco)) return
      if (this.fila.length || this.escoando) return this.conferirDepois(endereco, queria, tentativa)
      const lados = this.lados(endereco)
      const { lidos } = await this.decidir([endereco], () => this.consultar(lados, 6))
      // O lado que ficou mais longe do pedido
      const real = lados.map((l) => lidos.get(l)).filter((x) => x !== undefined).sort((a, b) => Math.abs(b - queria) - Math.abs(a - queria))[0]
      if (this.conferencias.has(endereco) || this.alvos.has(endereco)) return
      const insiste = tentativa < ESPERAS.length
      if (real === undefined) { // não respondeu: pergunta de novo, sem concluir nada
        if (insiste) this.conferirDepois(endereco, queria, tentativa + 1)
      } else if (igual(endereco, real, queria)) {
        if (!this.falaDe(endereco)) for (const l of lados) if (lidos.has(l)) this.valores.set(l, lidos.get(l))
      } else if (insiste && this.escrever(endereco, textoDe(endereco, queria))) {
        for (const l of lados) this.valores.set(l, queria)
        this.escritoEm.set(endereco, Date.now())
        this.conferirDepois(endereco, queria, tentativa + 1)
      } else {
        for (const l of lados) this.valores.set(l, real)
        this.emit('aviso', `A mesa não aceitou um ajuste em ${endereco}.`)
        this.emit('mudou')
      }
    }, this.conferirMs * ESPERAS[tentativa - 1] * (this.emPar(endereco) ? 2 : 1)))
  }

  // Leva um fader até o alvo, subindo suave
  levar(pedido, alvo) {
    const endereco = this.principal(pedido)
    if (!podeGravar(endereco)) throw new Error(`Não mudo ${endereco}`)
    if (!this.pronta || this.emprestado(endereco)) return false
    const v = Math.max(0, Math.min(1, alvo))
    // Já está lá: não manda nada
    const fala = this.falaDe(endereco)
    const indo = fala?.salvo.get(endereco) ?? this.alvos.get(endereco) ?? this.valores.get(endereco)
    if (Math.abs(indo - v) < 0.0005) return true
    // Falando agora: guarda pra quando soltar, sem mexer no que está valendo
    if (fala) { fala.salvo.set(endereco, v); this.guardarFalas() }
    else this.alvos.set(endereco, v)
    this.emit('mudou')
    return true
  }

  andar() {
    for (const [quem, f] of this.falas) if (Date.now() - f.vistaEm > FALA_SOLTA_MS) this.soltar(quem)
    if (!this.alvos.size) return
    if (!this.pronta) { this.alvos.clear(); return this.emit('mudou') }
    for (const [endereco, alvo] of this.alvos) {
      const v = proximoPasso(this.valores.get(endereco) ?? 0, alvo)
      if (v === alvo) this.alvos.delete(endereco)
      this.gravar(endereco, v)
    }
    this.emit('mudou')
  }

  // Devolve só o que este programa mudou (de um retorno, ou de todos)
  voltarAoComeco(retorno) {
    const dele = (e) => !retorno || e === `/bus/${retorno}/mix/fader` || e.endsWith(`/mix/0${retorno}/level`)
    let n = 0
    for (const e of this.mudados) {
      if (!dele(e) || this.emprestado(e) || !this.comeco.has(e) || this.valores.get(e) === this.comeco.get(e)) continue
      if (podeGravar(e) ? this.levar(e, this.comeco.get(e)) : this.gravar(e, this.comeco.get(e), true)) n++
    }
    return n
  }

  // ── Falar: a voz sai do PA e abre nos retornos até desligar ───────
  // Quantos quiserem ao mesmo tempo, cada um com o próprio microfone
  falaDe(endereco) {
    for (const f of this.falas.values()) if (f.salvo.has(endereco)) return f
    return null
  }

  falar(canal, quem, nivel) {
    const minha = this.falas.get(quem)
    if (minha) {
      minha.vistaEm = Date.now()
      return { ok: true }
    }
    if ([...this.falas.values()].some((f) => f.canal === canal)) return { erro: 'Esse microfone já está no Falar, em outro celular.' }
    if (!this.pronta) return { erro: this.motivo }
    const fader = faderDoCanal(canal)
    if (!FONTES.some((f) => f.id === canal && canal.startsWith('ch'))) return { erro: 'Esse canal não é de voz.' }
    const depois = RETORNOS.filter((r) => this.valores.get(pontoDoEnvio(canal, r)) > ANTES_DO_FADER)
    if (depois.length) return { erro: `No retorno ${depois.join(', ')} este canal depende do volume do PA. Falar não funciona assim.` }
    const salvo = new Map([[fader, this.alvos.get(fader) ?? this.valores.get(fader)]])
    for (const r of RETORNOS) {
      const e = envio(canal, r)
      salvo.set(e, this.alvos.get(e) ?? this.valores.get(e))
    }
    for (const e of salvo.keys()) this.alvos.delete(e)
    const mexidos = new Set([fader])
    this.falas.set(quem, { canal, salvo, mexidos, vistaEm: Date.now(), nome: this.valores.get(`/ch/${canal.slice(2)}/config/name`) })
    this.guardarFalas()
    this.gravar(fader, 0) // primeiro sai do PA, depois abre nos retornos
    for (const r of RETORNOS) {
      const e = envio(canal, r)
      if (salvo.get(e) < nivel) { mexidos.add(e); this.gravar(e, nivel) }
    }
    this.emit('mudou')
    return { ok: true }
  }

  guardarFalas() {
    if (!this.falas.size) return rmSync(this.arquivoDaFala, { force: true })
    writeFileSync(this.arquivoDaFala, JSON.stringify({ salvo: [...this.falas.values()].flatMap((f) => [...f.salvo]) }))
  }

  // Sem dizer quem, desliga todos
  soltar(quem) {
    if (!this.usb.ligada) return false // devolve quando o cabo voltar
    const saindo = quem ? [quem].filter((q) => this.falas.has(q)) : [...this.falas.keys()]
    for (const q of saindo) {
      const { salvo, canal, mexidos } = this.falas.get(q)
      this.falas.delete(q)
      const fader = faderDoCanal(canal)
      // O que o Falar mexeu volta sempre, mesmo que pareça igual: a mesa pode
      // ter aplicado atrasado
      for (const [e, v] of salvo) if (e !== fader && (mexidos.has(e) || this.valores.get(e) !== v)) this.gravar(e, v)
      this.gravar(fader, salvo.get(fader))
    }
    if (saindo.length) { this.guardarFalas(); this.emit('mudou') }
    return saindo.length > 0
  }

  // O programa caiu no meio de uma fala ou medição: o técnico decide devolver
  get emAberto() {
    return (!this.falas.size && existsSync(this.arquivoDaFala)) || (!this.emprestados && existsSync(this.arquivoDoEmprestimo))
  }
  devolverEmAberto() {
    if (!this.emAberto || !this.pronta) return false
    const ler = (a) => (existsSync(a) ? JSON.parse(readFileSync(a, 'utf8')) : null)
    for (const [e, v] of [...(ler(this.arquivoDaFala)?.salvo || []), ...(ler(this.arquivoDoEmprestimo) || [])]) this.gravar(e, v, true)
    rmSync(this.arquivoDaFala, { force: true })
    rmSync(this.arquivoDoEmprestimo, { force: true })
    this.emit('mudou')
    return true
  }

  // ── Parte técnica: só a tela do Mac chega aqui ────────────────────
  // Lê ajustes que não estão na leitura do dia a dia, antes de mexer neles
  async conhecer(enderecos, calma = false) {
    const { lidos, falta } = await this.consultar(this.comPares(enderecos), 25, calma)
    if (falta.size) throw new Error('A mesa não respondeu tudo pela rede. Tente de novo.')
    for (const [e, v] of lidos) {
      this.valores.set(e, v)
      if (!this.comeco.has(e)) this.comeco.set(e, v)
    }
    return lidos
  }

  // Grava e confere pela rede antes de seguir. Devolve o que a mesa recusou
  aplicar(pares) { return this.decidir(pares.map(([e]) => this.principal(e)), () => this.aplicarJa(pares)) }
  async aplicarJa(pares) {
    const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms))
    let falta = [...new Map(pares.map(([e, v]) => [this.principal(e), v]))]
    const temPar = falta.some(([e]) => this.emPar(e))
    for (let i = 0; i < 5 && falta.length; i++) {
      for (const [e, v] of falta) {
        this.alvos.delete(e)
        if (!this.gravar(e, v, true, false)) throw new Error(this.motivo || 'A mesa saiu da USB.')
        await dormir(4)
      }
      while (this.fila.length || this.escoando) await dormir(10)
      const errados = async (lista) => {
        const { lidos } = await this.consultar(this.comPares(lista.map(([e]) => e)))
        const bom = (e, v) => lidos.has(e) && igual(e, lidos.get(e), v)
        const ruins = lista.filter(([e, v]) => !this.lados(e).every((l) => bom(l, v)))
        for (const [e] of lista) if (!ruins.some(([r]) => r === e)) for (const l of this.lados(e)) this.valores.set(l, lidos.get(l))
        return ruins
      }
      await dormir(120)
      const enviados = falta
      falta = await errados(enviados)
      // Insistir enquanto o par ainda assenta só piora: espera primeiro
      for (let n = 0; temPar && falta.length && n < 8; n++) { await dormir(200); falta = await errados(enviados) }
      // Par só está certo se continuar certo: a mesa pode voltar atrás
      if (!falta.length && temPar) { await dormir(250); falta = await errados(enviados) }
    }
    this.emit('mudou')
    return falta.map(([e]) => e)
  }

  // Em uso por uma medição ou pela gravação: ninguém mais mexe até devolver
  emprestado(endereco) { return Boolean(this.emprestados?.some(([e]) => e === endereco)) }

  // Mexe por um instante e devolve. O que estava fica guardado em arquivo,
  // caso o programa caia no meio
  async emprestar(enderecos, fazer) {
    if (this.emprestados) throw new Error('Já tem uma medição em andamento.')
    const antes = await this.conhecer(enderecos)
    this.emprestados = [...antes]
    const mudadosAntes = new Set(this.mudados)
    writeFileSync(this.arquivoDoEmprestimo, JSON.stringify(this.emprestados))
    try {
      return await fazer(antes)
    } finally {
      const ficou = await this.aplicar(this.emprestados.filter(([e]) => this.principal(e) === e)).catch(() => ['tudo'])
      this.emprestados = null
      if (!ficou.length) {
        rmSync(this.arquivoDoEmprestimo, { force: true })
        for (const [e] of antes) if (!mudadosAntes.has(e)) this.mudados.delete(e)
      } else this.emit('aviso', 'Não consegui devolver tudo como estava. Use "Devolver como estava", no topo.')
      this.emit('mudou')
    }
  }

  // Ajuste que passa a ser o normal da mesa: "voltar ao começo" não desfaz
  assumir(prefixo) {
    for (const [e, v] of this.valores) if (e.startsWith(prefixo)) { this.comeco.set(e, v); this.mudados.delete(e) }
  }

  // Medidor sempre ligado, enquanto houver rede
  assinarMedidor(n) {
    const pedir = () => this.naRede && this.rede.send(montar('/meters', `/meters/${n}`, 's'), this.endereco.porta, this.endereco.host, () => {})
    this.relogios.push(setInterval(pedir, 4000))
    this.on('mudou', () => { if (this.naRede && !this[`m${n}`]) { this[`m${n}`] = true; pedir() } })
  }

  async medidor(n, ms) {
    const quadros = []
    let ultimo = 0
    const pegar = (v) => { quadros.push(v); ultimo = Date.now() }
    const assinar = () => this.endereco && this.rede.send(montar('/meters', `/meters/${n}`, 's'), this.endereco.porta, this.endereco.host, () => {})
    this.on(`/meters/${n}`, pegar)
    assinar()
    // O Wi-Fi pode perder o pedido: repete até chegar, e renova antes de vencer
    let pedido = Date.now()
    const renovar = setInterval(() => {
      if (Date.now() - ultimo < 150 && Date.now() - pedido < 5000) return
      pedido = Date.now()
      assinar()
    }, 60)
    await new Promise((ok) => setTimeout(ok, ms))
    clearInterval(renovar)
    this.off(`/meters/${n}`, pegar)
    return quadros
  }

  async fechar() {
    this.soltar()
    for (let i = 0; i < 40 && this.emprestados; i++) await new Promise((ok) => setTimeout(ok, 100))
    this.relogios.forEach(clearInterval)
    this.conferencias.forEach((t) => clearTimeout(t))
    while (this.fila.length || this.escoando) await new Promise((ok) => setTimeout(ok, 10))
    await this.usb.fechar()
    this.endereco = null // quem ainda estiver lendo para aqui
    try { this.rede.close() } catch { /* já fechou */ }
  }
}
