// Contas em cima do som gravado. Sem mesa nem áudio ao vivo, pra dar pra
// testar. Som: Float32Array a 48 kHz, 1.0 = o máximo antes de estourar
export const TAXA = 48000
export const emDb = (x) => 20 * Math.log10(Math.max(x, 1e-9))
export const percentil = (lista, p) => {
  const l = Float64Array.from(lista).sort()
  return l.length ? l[Math.min(l.length - 1, Math.floor((p / 100) * l.length))] : NaN
}

// ── Espectro ────────────────────────────────────────────────────────
function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1
    for (; j & b; b >>= 1) j ^= b
    j ^= b
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let t = 2; t <= n; t <<= 1) {
    const a = (-2 * Math.PI) / t
    for (let i = 0; i < n; i += t) {
      for (let k = 0; k < t / 2; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + t / 2
        const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c
        re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y
      }
    }
  }
}
export function potencia(som, inicio, n) {
  const re = new Float64Array(n), im = new Float64Array(n), p = new Float64Array(n / 2)
  for (let i = 0; i < n; i++) re[i] = (som[inicio + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
  fft(re, im)
  for (let i = 0; i < n / 2; i++) p[i] = re[i] ** 2 + im[i] ** 2
  return p
}
export const TERCOS = [50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500]
export function porTercos(som) {
  const n = 32768
  const soma = new Float64Array(n / 2)
  for (let i = 0; i + n <= som.length; i += n / 2) potencia(som, i, n).forEach((v, k) => { soma[k] += v })
  return TERCOS.map((c) => {
    let t = 0
    const a = Math.ceil((c / 2 ** (1 / 6)) * n / TAXA), b = Math.floor(c * 2 ** (1 / 6) * n / TAXA)
    for (let k = a; k <= b; k++) t += soma[k]
    return 10 * Math.log10(t + 1e-15)
  })
}

// ── Um instrumento ──────────────────────────────────────────────────
export function medir(som) {
  const bloco = TAXA / 20
  let pico = 0, soma = 0, estouros = 0
  for (const x of som) { const a = Math.abs(x); if (a > pico) pico = a; if (a >= 0.985) estouros++; soma += x * x }
  const picos = []
  for (let i = 0; i + bloco <= som.length; i += bloco) {
    let m = 0
    for (let k = i; k < i + bloco; k++) m = Math.max(m, Math.abs(som[k]))
    picos.push(emDb(m))
  }
  // Um esbarrão no microfone não decide o ganho: vale o pico que se repete
  return {
    segundos: som.length / TAXA, pico: emDb(pico), forte: percentil(picos, 98), medio: emDb(Math.sqrt(soma / som.length)),
    estourou: estouros > 3, tocando: picos.filter((p) => p > emDb(pico) - 30).length / Math.max(1, picos.length),
  }
}

// O trecho mais forte, pra tocar de volta e comparar
export function trechoForte(som, segundos) {
  const n = Math.min(som.length, Math.round(segundos * TAXA)), passo = TAXA / 2
  let melhor = 0, maior = -1
  for (let i = 0; i + n <= som.length; i += passo) {
    let s = 0
    for (let k = i; k < i + n; k += 8) s += som[k] * som[k]
    if (s > maior) { maior = s; melhor = i }
  }
  const t = som.slice(melhor, melhor + n)
  const beira = Math.min(960, n >> 1)
  for (let i = 0; i < beira; i++) { t[i] *= i / beira; t[n - 1 - i] *= i / beira }
  return t
}

// Ponto de partida por instrumento. alvo = quanto o compressor deve apertar
// nas notas fortes (dB)
export const TIPOS = {
  voz: { nome: 'Voz', corte: 100, razao: 3, ataque: 10, volta: 120, alvo: 5 },
  baixo: { nome: 'Baixo', corte: 30, razao: 3, ataque: 24, volta: 120, alvo: 4 },
  violao: { nome: 'Violão', corte: 80, razao: 2.5, ataque: 20, volta: 150, alvo: 3 },
  guitarra: { nome: 'Guitarra', corte: 90 },
  teclado: { nome: 'Teclado', corte: 40 },
  bumbo: { nome: 'Bumbo', corte: 30, razao: 4, ataque: 25, volta: 100, alvo: 4 },
  caixa: { nome: 'Caixa', corte: 80, razao: 3, ataque: 10, volta: 100, alvo: 4 },
  tom: { nome: 'Tom', corte: 60 },
  surdo: { nome: 'Surdo', corte: 40 },
  over: { nome: 'Over (pratos)', corte: 150 },
}
export function tipoPeloNome(nome) {
  const n = String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const achado = [['bumbo|kick', 'bumbo'], ['caixa|snare', 'caixa'], ['surdo|floor', 'surdo'], ['tom', 'tom'], ['over|prato|oh', 'over'],
    ['baixo|bass', 'baixo'], ['violao|acoust', 'violao'], ['g[tr]{1,2}r?\\b|guit', 'guitarra'], ['tecl|key|piano|synth', 'teclado']]
    .find(([r]) => new RegExp(`(^|\\s)(${r})`).test(n))
  return achado ? achado[1] : 'voz'
}

export const PICO_CERTO = -11
export const BOM = [-14.5, -7.5]
export function ganhoCerto(ganho, m) {
  if (m.estourou) return { ganho: Math.max(-12, ganho - 12), repetir: true, porque: 'Estourou. Baixei bastante: grave de novo pra acertar.' }
  if (m.forte >= BOM[0] && m.forte <= BOM[1]) return { ganho, porque: `Pico em ${m.forte.toFixed(0)} dB: está bom, com folga.` }
  const novo = Math.round(Math.max(-12, Math.min(60, ganho + PICO_CERTO - m.forte)) * 2) / 2
  return { ganho: novo, porque: m.forte < BOM[0] ? `Chegando baixo: pico em ${m.forte.toFixed(0)} dB.` : `Perto de estourar: pico em ${m.forte.toFixed(0)} dB.` }
}

// ── As caixas ───────────────────────────────────────────────────────
// Ruído rosa tem a mesma força em cada terço de oitava. O que sobrar ou
// faltar no microfone é da caixa e da sala. Uma sala agradável tem um pouco
// mais de grave e um pouco menos de agudo
const CURVA = (f) => (f < 125 ? 3 : f < 1000 ? 3 - 3 * Math.log2(f / 125) / 3 : -1.2 * Math.log2(f / 1000))
export function respostaDaSala(som) {
  const t = porTercos(som)
  const desvio = t.map((v, i) => v - CURVA(TERCOS[i]))
  const meio = desvio.filter((_, i) => TERCOS[i] >= 315 && TERCOS[i] <= 3150)
  const ref = percentil(meio, 50)
  return TERCOS.map((f, i) => ({ f, db: desvio[i] - ref }))
}
// Só cortes, no máximo 4, até 6 dB cada. Buraco não se conserta com EQ, e
// acima de 8 kHz um over não serve de régua
export function cortesDaSala(resposta, quantos = 4) {
  const r = resposta.map((x) => ({ ...x }))
  const cortes = []
  while (cortes.length < quantos) {
    const uteis = r.filter((x) => x.f >= 63 && x.f <= 8000)
    const p = uteis.reduce((a, b) => (b.db > a.db ? b : a))
    if (p.db < 3) break
    const largura = uteis.filter((x) => Math.abs(Math.log2(x.f / p.f)) < 1 && x.db > p.db / 2).length
    const q = largura <= 1 ? 4 : largura <= 2 ? 2.5 : largura <= 3 ? 1.6 : 1
    const g = -Math.min(6, Math.round(p.db * 0.7 * 2) / 2)
    cortes.push({ f: p.f, g, q })
    for (const x of r) x.db += g / (1 + (2 * q * Math.log2(x.f / p.f)) ** 2)
    p.db = Math.min(p.db, 2.9) // não insiste no mesmo ponto
  }
  return cortes.sort((a, b) => a.f - b.f)
}

// Microfonia: um apito fino, que fica parado no mesmo tom e sobra muito
// acima do resto. Nota de instrumento tem harmônicos fortes junto
export function acharApito(som) {
  const n = 16384, quadros = []
  for (let i = 0; i + n <= som.length; i += n / 2) {
    const p = potencia(som, i, n)
    let k = 0
    for (let j = Math.round(80 * n / TAXA); j < 12000 * n / TAXA; j++) if (p[j] > p[k]) k = j
    const perto = []
    for (let j = Math.round(k / 1.5); j < k * 1.5; j++) if (Math.abs(j - k) > 6) perto.push(p[j])
    const harmonico = Math.max(...[2, 3].map((h) => Math.max(...p.slice(Math.max(0, h * k - 4), h * k + 5), 0)))
    quadros.push({ f: (k * TAXA) / n, sobra: 10 * Math.log10(p[k] / (percentil(perto, 50) + 1e-15)), harmonico: 10 * Math.log10((harmonico + 1e-15) / p[k]), nivel: p[k] })
  }
  if (quadros.length < 3) return null
  const f = percentil(quadros.map((q) => q.f), 50)
  const firmes = quadros.filter((q) => Math.abs(Math.log2(q.f / f)) < 1 / 24 && q.sobra > 35 && q.harmonico < -20)
  return firmes.length / quadros.length >= 0.7 ? { f: Math.round(f), sobra: Math.round(percentil(firmes.map((q) => q.sobra), 50)) } : null
}

export function ruidoRosa(segundos, db = -20) {
  const n = Math.round(segundos * TAXA), s = new Float32Array(n)
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, soma = 0
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1
    a = 0.99886 * a + w * 0.0555179; b = 0.99332 * b + w * 0.0750759; c = 0.969 * c + w * 0.153852
    d = 0.8665 * d + w * 0.3104856; e = 0.55 * e + w * 0.5329522; f = -0.7616 * f - w * 0.016898
    s[i] = a + b + c + d + e + f + g + w * 0.5362; g = w * 0.115926
    soma += s[i] ** 2
  }
  const k = 10 ** (db / 20) / Math.sqrt(soma / n), beira = TAXA / 4
  for (let i = 0; i < n; i++) s[i] = Math.max(-0.7, Math.min(0.7, s[i] * k * Math.min(1, i / beira, (n - i) / beira)))
  return s
}
