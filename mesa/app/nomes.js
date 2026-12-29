// Endereço da mesa → nome que a banda entende, com o valor na unidade certa.
// Só do que o programa sabe gravar; o resto volta null
import { FONTES, RETORNOS, paraDb, podeGravar } from './protocolo.js'
import { podeRegular, real } from './regulagem.js'

const virgula = (x) => String(Math.round(x * 10) / 10).replace('.', ',')
const emDb = (x) => `${x > 0.04 ? '+' : ''}${virgula(x)} dB`
const volumeEm = (v) => (v <= 0 ? 'fechado' : emDb(paraDb(v)))
const ligado = (v) => (v ? 'ligado' : 'desligado')

// campo: [nome, valor já em unidade real → texto]
const DO_SOM = {
  gain: ['ganho', (x) => `${virgula(x)} dB`],
  'preamp/hpon': ['corte de graves', ligado],
  'preamp/hpf': ['corte de graves', (x) => `${Math.round(x)} Hz`],
  'gate/thr': ['threshold do gate', (x) => `${virgula(x)} dB`],
  'dyn/on': ['compressor', ligado],
  'dyn/thr': ['threshold do compressor', (x) => `${virgula(x)} dB`],
  'dyn/ratio': ['razão do compressor', (x) => `${virgula(x)}:1`],
  'dyn/attack': ['ataque do compressor', (x) => `${Math.round(x)} ms`],
  'dyn/release': ['release do compressor', (x) => `${Math.round(x)} ms`],
  'dyn/mgain': ['saída do compressor', (x) => `+${virgula(x)} dB`],
}
const DO_EQ = {
  type: ['tipo', String], f: ['frequência', (x) => `${Math.round(x)} Hz`], g: ['ganho', emDb], q: ['largura', virgula],
}

export function nomeador(banda) {
  const canal = (n) => banda.nomeDoPar(FONTES[n - 1]) || `Canal ${n}`
  const dono = (r) => banda.nomeDoRetorno(r)
  return function descrever(endereco) {
    // O click tem o próprio preparo: mexer nele por aqui poderia abrir no PA
    if (endereco.startsWith('/rtn/3/') || endereco.endsWith('/rtnsw') || !(podeGravar(endereco) || podeRegular(endereco))) return null
    let m
    if ((m = /^\/(?:ch|headamp)\/(\d\d)\/(.+)$/.exec(endereco)) && Object.hasOwn(DO_SOM, m[2])) {
      const [campo, texto] = DO_SOM[m[2]]
      return { grupo: 'som', nome: `${canal(Number(m[1]))}, ${campo}`, texto: (v) => texto(real(endereco, v)) }
    }
    if ((m = /^\/ch\/(\d\d)\/mix\/(fader|on)$/.exec(endereco))) {
      return { grupo: 'pa', nome: `${canal(Number(m[1]))}${m[2] === 'on' ? '' : ' no PA'}`, texto: m[2] === 'on' ? (v) => (v ? 'aberto' : 'mudo') : volumeEm }
    }
    if (endereco === '/rtn/4/mix/fader') return { grupo: 'pa', nome: `${banda.nomeDaFonte(FONTES.at(-1)) || 'Playlist'} no PA`, texto: volumeEm }
    if ((m = /^\/bus\/(\d)\/mix\/fader$/.exec(endereco))) return { grupo: `r${m[1]}`, nome: `Volume geral de ${dono(Number(m[1]))}`, texto: volumeEm }
    if ((m = /^(\/.+)\/mix\/(\d\d)\/level$/.exec(endereco))) {
      const f = FONTES.find((x) => x.base === m[1]), r = Number(m[2])
      const quem = (f.id.startsWith('ch') ? canal(Number(f.id.slice(2))) : banda.nomeDaFonte(f)) || f.id
      return RETORNOS.includes(r) ? { grupo: `r${r}`, nome: `${quem} no retorno de ${dono(r)}`, texto: volumeEm } : { grupo: 'efeitos', nome: `${quem} no efeito ${r - 6}`, texto: volumeEm }
    }
    if ((m = /^\/(lr|bus\/(\d))\/eq\/(.+)$/.exec(endereco))) {
      const onde = m[2] ? `EQ do retorno de ${dono(Number(m[2]))}` : 'EQ do PA'
      if (m[3] === 'on') return { grupo: 'eq', nome: onde, texto: ligado }
      if (m[3] === 'mode') return { grupo: 'eq', nome: `${onde}, modo`, texto: String }
      const [b, campo] = m[3].split('/'), [nome, texto] = DO_EQ[campo]
      return { grupo: 'eq', nome: `${onde}, faixa ${b}, ${nome}`, texto: (v) => texto(real(endereco, v)) }
    }
    return null
  }
}

export const nomeDoGrupo = (banda, id) => ({ som: 'Ganhos, cortes e compressores', pa: 'Volumes do PA', efeitos: 'Envios pros efeitos', eq: 'EQ das saídas' })[id] || `Retorno de ${banda.nomeDoRetorno(Number(id.slice(1)))}`
