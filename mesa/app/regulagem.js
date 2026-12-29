// Ajustes técnicos (ganho, corte, compressor, EQ das saídas): só a tela do
// Mac mexe neles. A mesa guarda tudo em 0..1; aqui fica a conversão pra
// unidade de verdade e o texto que ela aceita pela USB
import { paraDb, paraNivel, podeGravar, textoUsb } from './protocolo.js'

export const RAZOES = [1.1, 1.3, 1.5, 2, 2.5, 3, 4, 5, 7, 10, 20, 100]
export const TIPO_PARAMETRICO = 2
const reta = (a, b) => ({ de: (v) => a + (b - a) * v, para: (x) => (x - a) / (b - a) })
const curva = (a, b) => ({ de: (v) => a * (b / a) ** v, para: (x) => Math.log(x / a) / Math.log(b / a) })
const chave = { de: (v) => v, para: (x) => x, texto: (x) => (x ? 'ON' : 'OFF'), inteiro: true }
const numero = { de: (v) => v, para: (x) => x, texto: String, inteiro: true }
const nivel = { de: paraDb, para: paraNivel }

const CANAL = '/ch/(?:0[1-9]|1[0-6])'
const SAIDA = '/(?:lr|bus/[1-6])'
const CAMPOS = [
  ['/headamp/(?:0[1-9]|1[0-6])/gain', reta(-12, 60)],
  [`${CANAL}/preamp/hpf`, curva(20, 400)],
  [`${CANAL}/preamp/(?:hpon|rtnsw)`, chave],
  [`${CANAL}/mix/on`, chave],
  [`${CANAL}/mix/(?:0[7-9]|10)/level`, nivel],
  [`${CANAL}/gate/thr`, reta(-80, 0)],
  [`${CANAL}/dyn/on`, chave],
  [`${CANAL}/dyn/thr`, reta(-60, 0)],
  [`${CANAL}/dyn/ratio`, { de: (v) => RAZOES[v], para: (x) => RAZOES.indexOf(x), texto: (x) => (x < 10 ? x.toFixed(1) : String(x)), inteiro: true }],
  [`${CANAL}/dyn/attack`, reta(0, 120)],
  [`${CANAL}/dyn/release`, curva(5, 4000)],
  [`${CANAL}/dyn/mgain`, reta(0, 24)],
  [`${SAIDA}/eq/on`, chave],
  [`${SAIDA}/eq/(?:mode|[1-6]/type)`, numero],
  [`${SAIDA}/eq/[1-6]/f`, curva(20, 20000)],
  [`${SAIDA}/eq/[1-6]/g`, reta(-15, 15)],
  [`${SAIDA}/eq/[1-6]/q`, { de: (v) => curva(0.3, 10).de(1 - v), para: (x) => 1 - curva(0.3, 10).para(x) }],
  ['/rtn/[34]/mix/fader', nivel],
  ['/rtn/3/(?:mix/(?:lr|on)|preamp/rtnsw)', chave],
  ['/rtn/3/config/color', numero],
  ['/rtn/3/config/name', { ...numero, texto: (x) => `"${x}"` }],
  // Par da USB: 0 vira U0102 … 8 vira U1718 (o número sozinho a mesa ignora)
  ['/rtn/3/config/rtnsrc', { ...numero, texto: (x) => `U${[1, 2].map((n) => String(x * 2 + n).padStart(2, '0')).join('')}` }],
].map(([r, c]) => [new RegExp(`^${r}$`), c])

const campo = (endereco) => CAMPOS.find(([r]) => r.test(endereco))?.[1] || null
export const podeRegular = (endereco) => Boolean(campo(endereco))
export const inteiro = (endereco) => Boolean(campo(endereco)?.inteiro)
// 0..1 da mesa → dB, Hz, ms…  e o contrário
export const real = (endereco, v) => (campo(endereco) || nivel).de(v)
export const bruto = (endereco, x) => {
  const c = campo(endereco) || nivel
  const v = c.para(x)
  return c.inteiro ? v : Math.max(0, Math.min(1, v))
}
export function textoDe(endereco, v) {
  if (podeGravar(endereco)) return textoUsb(endereco, v)
  const c = campo(endereco)
  if (!c) throw new Error(`Não mudo ${endereco}`)
  const x = c.de(v)
  return `${endereco} ${c.texto ? c.texto(x) : Number(x.toFixed(2))}`
}
