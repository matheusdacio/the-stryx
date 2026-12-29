// Usado pela tela do celular e pela do Mac
export const CORES = ['#6b7280', '#e63946', '#10b981', '#eab308', '#3b82f6', '#d946ef', '#06b6d4', '#e5e7eb']
export const cor = (n) => CORES[n % 8]

export function paraDb(v) {
  if (v <= 0) return -90
  if (v >= 0.5) return 40 * v - 30
  if (v >= 0.25) return 80 * v - 50
  if (v >= 0.0625) return 160 * v - 70
  return 480 * v - 90
}
export function paraNivel(db) {
  if (db >= 10) return 1
  if (db >= -10) return (db + 30) / 40
  if (db >= -30) return (db + 50) / 80
  if (db >= -60) return (db + 70) / 160
  return db > -90 ? (db + 90) / 480 : 0
}
export function textoDb(v) {
  if (v <= 0) return 'fechado'
  const db = Math.round(paraDb(v)) || 0
  return `${db > 0 ? '+' : ''}${db} dB`
}

export function el(tag, props = {}, ...filhos) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (v === true) e.setAttribute(k, '')
    else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v)
  }
  e.append(...filhos.flat(Infinity).filter((f) => f !== null && f !== undefined && f !== false))
  return e
}

export async function mandar(caminho, corpo = {}, cabecalhos = {}) {
  try {
    const r = await fetch(`/api/${caminho}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-stryx': '1', ...cabecalhos }, body: JSON.stringify(corpo),
    })
    return await r.json()
  } catch {
    return { erro: 'Sem ligação com o Mac.' }
  }
}

// Redesenha a tela inteira só quando algo mudou, nunca com o dedo ou o mouse
// apertado (trocar o botão no meio do clique perderia o clique), e devolve
// o foco do teclado pro mesmo lugar
export function redesenhar(tela, montar) {
  let ultimo = '', apertado = false, falta = null
  const aplicar = (estado) => {
    if (apertado) { falta = estado; return }
    const s = JSON.stringify(estado)
    if (s === ultimo) return
    const foco = document.activeElement
    if (foco?.tagName === 'SELECT' && tela.contains(foco)) { falta = estado; return }
    ultimo = s
    const chave = (e) => `${e.tagName}|${e.getAttribute('aria-label') || e.textContent}`
    const onde = foco && foco !== document.body && tela.contains(foco) ? chave(foco) : null
    tela.replaceChildren(...montar())
    if (onde) [...tela.querySelectorAll('button,select,input')].find((e) => chave(e) === onde)?.focus()
  }
  const soltar = () => { apertado = false; if (falta) { const f = falta; falta = null; setTimeout(() => aplicar(f)) } }
  tela.addEventListener('pointerdown', (e) => { apertado = e.target.tagName !== 'SELECT' })
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, () => setTimeout(soltar))
  tela.addEventListener('focusout', () => setTimeout(soltar))
  return { aplicar, esquecer: () => { ultimo = '' } }
}

// Fica ouvindo o Mac. O navegador religa sozinho; se ele desistir, a gente
// insiste. Sem notícia por 10s conta como fora do ar
export function ouvir(caminho, aoReceber, aoCair) {
  let fonte, ultima = Date.now()
  const abrir = () => {
    fonte?.close()
    fonte = new EventSource(caminho)
    fonte.onmessage = (e) => { ultima = Date.now(); aoReceber(JSON.parse(e.data)) }
    fonte.onerror = () => aoCair()
  }
  abrir()
  setInterval(() => {
    if (Date.now() - ultima < 10000 && fonte.readyState !== EventSource.CLOSED) return
    aoCair()
    ultima = Date.now()
    abrir()
  }, 2000)
}
