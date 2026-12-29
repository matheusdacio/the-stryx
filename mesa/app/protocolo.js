// Língua da MR-18 (linha X AIR): endereços, níveis e formatos. Lógica pura,
// sem rede nem USB, pra dar pra testar.
//  • pela rede (UDP): OSC binário, nível em 0..1
//  • pela USB (MIDI): o mesmo endereço em texto, nível em dB
import { Buffer } from 'node:buffer'

export const PORTA = 10024
export const RETORNOS = [1, 2, 3, 4, 5, 6]
const dois = (n) => String(n).padStart(2, '0')

// De onde vem o som que cada um ouve no retorno. O Playlist é o retorno do
// efeito 4 com entrada USB: a música que sai do Mac
export const FONTES = [
  ...Array.from({ length: 16 }, (_, i) => ({ id: `ch${dois(i + 1)}`, base: `/ch/${dois(i + 1)}` })),
  { id: 'aux', base: '/rtn/aux' },
  { id: 'playlist', base: '/rtn/4' },
]
export const baseDaFonte = (id) => FONTES.find((f) => f.id === id)?.base
export const envio = (id, retorno) => `${baseDaFonte(id)}/mix/${dois(retorno)}/level`
export const pontoDoEnvio = (id, retorno) => `${baseDaFonte(id)}/mix/${dois(retorno)}/tap`
export const volume = (retorno) => `/bus/${retorno}/mix/fader`
export const envioDoClick = (retorno) => `/rtn/3/mix/${dois(retorno)}/level`
export const faderDoCanal = (id) => `${baseDaFonte(id)}/mix/fader`

// Lista fechada: é só isto que o programa consegue mudar. Ganho, phantom,
// Main e roteamento ficam fora, mesmo que alguém peça
const GRAVAVEIS = [
  /^\/ch\/(0[1-9]|1[0-6])\/mix\/0[1-6]\/level$/,
  /^\/rtn\/(aux|3|4)\/mix\/0[1-6]\/level$/, // 3 é o click
  /^\/bus\/[1-6]\/mix\/fader$/,
  /^\/ch\/(0[1-9]|1[0-6])\/mix\/fader$/, // só o botão Falar usa
]
export const podeGravar = (endereco) => GRAVAVEIS.some((r) => r.test(endereco))

// ── Canais em par (link) ───────────────────────────────────────────
// A mesa espelha um lado no outro. Pan e nome são de cada um
export const elo = (impar) => `/config/chlink/${impar}-${impar + 1}`
export const PARES = [1, 3, 5, 7, 9, 11, 13, 15]
const DO_PAR = /^\/(ch|headamp)\/(\d\d)\/(?!config\/|automix\/|mix\/pan$|mix\/\d\d\/pan$)(.+)$/
// [lado ímpar, lado par] do mesmo ajuste, ou null se ele não se espelha
export function doisLados(endereco) {
  const m = DO_PAR.exec(endereco)
  if (!m || Number(m[2]) > 16) return null
  const impar = Number(m[2]) - ((Number(m[2]) + 1) % 2)
  return [impar, impar + 1].map((n) => `/${m[1]}/${dois(n)}/${m[3]}`)
}

// ── Níveis ──────────────────────────────────────────────────────────
export const FECHADO = -90
export function paraDb(v) {
  if (v <= 0) return FECHADO
  if (v >= 0.5) return 40 * Math.min(v, 1) - 30
  if (v >= 0.25) return 80 * v - 50
  if (v >= 0.0625) return 160 * v - 70
  return 480 * v - 90
}
export function paraNivel(db) {
  if (db >= 10) return 1
  if (db >= -10) return (db + 30) / 40
  if (db >= -30) return (db + 50) / 80
  if (db >= -60) return (db + 70) / 160
  if (db > FECHADO) return (db + 90) / 480
  return 0
}
export const textoUsb = (endereco, v) => `${endereco} ${Number(paraDb(v).toFixed(2))}`

// ── OSC binário ─────────────────────────────────────────────────────
const texto = (s) => {
  const b = Buffer.from(s, 'latin1')
  return Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))])
}
// Sem valor é pergunta. tipo: 'f', 'i' ou 's'
export function montar(endereco, valor, tipo = 'f') {
  if (valor === undefined) return texto(endereco)
  if (tipo === 's') return Buffer.concat([texto(endereco), texto(',s'), texto(valor)])
  const n = Buffer.alloc(4)
  if (tipo === 'i') n.writeInt32BE(valor)
  else n.writeFloatBE(valor)
  return Buffer.concat([texto(endereco), texto(`,${tipo}`), n])
}
// null quando não é uma mensagem que interessa (medidor, pacote quebrado)
export function abrir(buf) {
  const ler = (i) => {
    const f = buf.indexOf(0, i)
    if (f < 0) throw new Error('texto sem fim')
    return [buf.toString('latin1', i, f), f + 4 - (f % 4)]
  }
  try {
    let [endereco, i] = ler(0)
    if (!endereco.startsWith('/')) return null
    if (i >= buf.length) return { endereco, valores: [] }
    const [tipos, inicio] = ler(i)
    i = inicio
    const valores = []
    for (const t of tipos.slice(1)) {
      if (t === 'f') { valores.push(buf.readFloatBE(i)); i += 4 }
      else if (t === 'i') { valores.push(buf.readInt32BE(i)); i += 4 }
      else if (t === 's') { const [s, p] = ler(i); valores.push(s); i = p }
      else return null
    }
    return { endereco, valores }
  } catch {
    return null
  }
}

// Medidores (/meters/N): inteiros de 16 bits em 1/256 de dB
export function abrirMedidor(buf) {
  const i = buf.indexOf(',b\0\0', 0, 'latin1')
  if (i < 0 || !buf.toString('latin1', 0, 8).startsWith('/meters/')) return null
  const n = buf.readInt32LE(i + 8)
  if (n < 1 || i + 12 + n * 2 > buf.length) return null
  return { endereco: buf.toString('latin1', 0, buf.indexOf(0)), valores: Array.from({ length: n }, (_, k) => buf.readInt16LE(i + 12 + k * 2) / 256) }
}

// ── Avisos da mesa pela USB (Control Change, canal MIDI 1 = faders) ──
export function faderesDoMidi(bytes) {
  const achados = []
  for (let i = 0; i + 2 < bytes.length; i++) {
    if (bytes[i] !== 0xb0 || bytes[i + 1] > 127 || bytes[i + 2] > 127) continue
    const [, n, v] = bytes.slice(i, i + 3)
    let endereco = null
    if (n <= 15) endereco = `/ch/${dois(n + 1)}/mix/fader`
    else if (n >= 21 && n <= 26) endereco = `/bus/${n - 20}/mix/fader`
    if (endereco) achados.push({ endereco, valor: v / 127 })
    i += 2
  }
  return achados
}

// ── O que ler ───────────────────────────────────────────────────────
export const ESSENCIAIS = [
  ...FONTES.flatMap(({ id, base }) => [
    `${base}/config/name`, `${base}/config/color`, `${base}/mix/fader`, `${base}/mix/on`,
    ...RETORNOS.flatMap((r) => [envio(id, r), pontoDoEnvio(id, r)]),
  ]),
  ...RETORNOS.flatMap((r) => [`/bus/${r}/config/name`, `/bus/${r}/config/color`, volume(r), `/bus/${r}/mix/on`]),
  ...PARES.map(elo),
  ...Array.from({ length: 16 }, (_, i) => `/headamp/${dois(i + 1)}/gain`), // pra perceber se mudar por fora
  ...['mix/lr', 'preamp/rtnsw', 'config/rtnsrc', 'mix/on', 'mix/fader'].map((c) => `/rtn/3/${c}`), ...RETORNOS.map(envioDoClick),
]

// Cópia mais completa, guardada em arquivo a cada leitura. Não cobre
// parâmetros de efeito: a cena do M-AIR Edit continua valendo
const NUM = (de, ate) => Array.from({ length: ate - de + 1 }, (_, i) => de + i)
const EQ = (n) => NUM(1, n).flatMap((b) => ['type', 'f', 'g', 'q'].map((x) => `eq/${b}/${x}`))
const DYN = 'on mode det env thr ratio knee mgain attack hold release mix keysrc auto filter/on filter/type filter/f'
  .split(' ').map((x) => `dyn/${x}`)
const DO_CANAL = [
  ...'config/insrc config/rtnsrc preamp/rtntrim preamp/rtnsw preamp/invert preamp/hpon preamp/hpf'.split(' '),
  ...'on mode thr range attack hold release keysrc filter/on filter/type filter/f'.split(' ').map((x) => `gate/${x}`),
  ...DYN, 'insert/on', 'eq/on', ...EQ(4), 'mix/lr', 'mix/pan', 'grp/dca', 'grp/mute', 'automix/group', 'automix/weight',
  ...NUM(7, 10).flatMap((b) => [`mix/${dois(b)}/level`, `mix/${dois(b)}/tap`]),
  'mix/01/pan', 'mix/03/pan', 'mix/05/pan',
]
export const COMPLETO = [...new Set([
  ...ESSENCIAIS,
  ...NUM(1, 16).flatMap((c) => [
    ...DO_CANAL.map((x) => `/ch/${dois(c)}/${x}`), `/headamp/${dois(c)}/gain`, `/headamp/${dois(c)}/phantom`,
  ]),
  ...NUM(1, 4).flatMap((n) => [`/dca/${n}/on`, `/dca/${n}/fader`, `/dca/${n}/config/name`]),
  ...['/lr', ...RETORNOS.map((r) => `/bus/${r}`)].flatMap((p) => ['eq/on', 'eq/mode', ...EQ(6), ...DYN].map((x) => `${p}/${x}`)),
  '/lr/mix/on', '/lr/mix/fader', '/lr/mix/pan',
])]
