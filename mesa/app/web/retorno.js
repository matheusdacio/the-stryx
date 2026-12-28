import { cor, el, mandar, ouvir, redesenhar, paraDb, paraNivel, textoDb } from './comum.js'

const tela = document.getElementById('tela')
// randomUUID não existe fora de https; getRandomValues sim
let eu = localStorage.getItem('stryx-aparelho')
if (!/^[a-f0-9]{32}$/.test(eu || '')) {
  eu = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  localStorage.setItem('stryx-aparelho', eu)
}
const api = (acao, corpo) => mandar(acao, corpo, { 'x-aparelho': eu })

let visao = null
let noAr = false
let montada = null // qual tela está desenhada
let recado = null
let recadoTimer = null
const faders = new Map()

function avisar(texto) {
  recado = texto
  clearTimeout(recadoTimer)
  recadoTimer = setTimeout(() => { recado = null; desenhar() }, 5000)
  desenhar()
}
async function fazer(acao, corpo, sucesso) {
  const r = await api(acao, corpo)
  if (r.erro) avisar(r.erro)
  else if (sucesso) avisar(sucesso)
  return !r.erro
}

// Um pedido por vez, sempre com o valor mais novo: numa rede lenta o fader
// não fica andando sozinho depois que a pessoa soltou
function criarFader(fonte) {
  let v = 0, max = 1, travadoAte = 0, arrasto = null, indo = false, proximo = null
  const cheio = el('span', { class: 'cheio' })
  const teto = el('span', { class: 'teto' })
  const nome = el('span')
  const db = el('span', { class: 'db' })
  const pista = el('div', { class: 'pista', role: 'slider', tabindex: '0', 'aria-valuemin': '-90' }, cheio, teto, el('div', { class: 'texto' }, nome, db))
  const caixa = el('div', { class: 'fader' },
    el('button', { type: 'button', onclick: () => passo(-1) }, '−'), pista, el('button', { type: 'button', onclick: () => passo(1) }, '+'))
  const [menos, , mais] = caixa.children

  const pintar = () => {
    cheio.style.width = `${v * 100}%`
    teto.style.left = `${max * 100}%`
    db.textContent = textoDb(v)
    pista.setAttribute('aria-valuenow', Math.round(paraDb(v)))
    pista.setAttribute('aria-valuetext', textoDb(v))
  }
  const enviar = async () => {
    if (indo) return
    indo = true
    while (proximo !== null) {
      const valor = proximo
      proximo = null
      const r = await api('ajuste', { fonte, v: valor })
      if (r.erro) { avisar(r.erro); travadoAte = 0; break }
      await new Promise((ok) => setTimeout(ok, 40))
    }
    indo = false
  }
  const mudar = (novo) => {
    if (!noAr || !visao?.pronta) return
    v = Math.max(0, Math.min(max, novo))
    travadoAte = Date.now() + 700
    proximo = v
    pintar()
    enviar()
  }
  const passo = (d) => mudar(v <= 0 && d > 0 ? paraNivel(-40) : paraDb(v) + d <= -60 ? 0 : paraNivel(paraDb(v) + d))

  pista.addEventListener('pointerdown', (e) => {
    if (e.button || !noAr || !visao?.pronta) return
    arrasto = { x: e.clientX, v }
    pista.setPointerCapture(e.pointerId)
    caixa.classList.add('arrastando')
  })
  pista.addEventListener('pointermove', (e) => {
    if (!arrasto) return
    const d = (e.clientX - arrasto.x) / pista.clientWidth
    if (Math.abs(d) > 0.004) mudar(arrasto.v + d)
  })
  const largar = () => { arrasto = null; caixa.classList.remove('arrastando') }
  pista.addEventListener('pointerup', largar)
  pista.addEventListener('pointercancel', largar)
  pista.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
    if (d) { e.preventDefault(); passo(d) }
  })
  return {
    caixa,
    atualizar(f) {
      max = f.max
      if (!arrasto && Date.now() > travadoAte && proximo === null) v = f.v
      nome.textContent = f.nome
      pista.setAttribute('aria-label', f.nome)
      menos.setAttribute('aria-label', `Abaixar ${f.nome}`)
      mais.setAttribute('aria-label', `Aumentar ${f.nome}`)
      caixa.style.setProperty('--cor', f.cor)
      caixa.classList.toggle('eu', Boolean(f.eu))
      pintar()
    },
  }
}

// ── Falar: vale enquanto o dedo está no botão ────────────────────────
let pulso = null
const botaoFalar = el('button', { class: 'falar', type: 'button' }, 'Segure pra falar com a banda')
async function comecarAFalar(e) {
  e?.preventDefault()
  if (pulso || !noAr || !visao?.pronta) return
  if (e?.pointerId !== undefined) botaoFalar.setPointerCapture(e.pointerId)
  const bater = async () => {
    const r = await api('falar', { ligado: true })
    if (r.erro && pulso) { pararDeFalar(); avisar(r.erro) }
  }
  pulso = setInterval(bater, 500)
  desenhar()
  await bater()
  if (!pulso) api('falar', { ligado: false }) // soltou antes de a mesa abrir
}
function pararDeFalar() {
  if (!pulso) return
  clearInterval(pulso)
  pulso = null
  api('falar', { ligado: false })
  desenhar()
}
botaoFalar.addEventListener('pointerdown', comecarAFalar)
for (const fim of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) botaoFalar.addEventListener(fim, pararDeFalar)
botaoFalar.addEventListener('contextmenu', (e) => e.preventDefault())
botaoFalar.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) comecarAFalar(e) })
botaoFalar.addEventListener('keyup', pararDeFalar)
document.addEventListener('visibilitychange', () => { if (document.hidden) pararDeFalar() })
window.addEventListener('pagehide', pararDeFalar)

// ── Telas ────────────────────────────────────────────────────────────
const sinal = el('span', { class: 'sinal' })
const titulo = el('h1', { class: 'titulo' })
const faixa = el('p', { class: 'faixa', role: 'status', hidden: true })
const lista = el('div', { style: 'display:grid;gap:8px' })
const usar = el('button', { class: 'btn pequeno', type: 'button', onclick: () => fazer('usar', {}, 'Pronto, voltou o seu retorno salvo.') }, 'Usar o salvo')
const rodape = el('div', { class: 'rodape' }, botaoFalar)
let ordem = ''

function telaDeEscolha() {
  const v = visao
  if (v.estado === 'esperando') {
    return [el('h1', { class: 'titulo' }, `Retorno de ${v.nome}`), el('p', {}, 'Agora é só liberar este celular no Mac.'),
      el('button', { class: 'btn', type: 'button', onclick: () => api('sair') }, 'Escolher outro nome')]
  }
  if (!v.retornos.length) return [el('h1', { class: 'titulo' }, 'Meu retorno'), el('p', {}, v.motivo || 'Esperando a mesa.')]
  return [el('h1', { class: 'titulo' }, 'Quem é você?'), el('p', { class: 'sub' }, 'Escolha o seu retorno. Só na primeira vez.'),
    el('div', { class: 'escolha' }, v.retornos.map(({ r, nome }) => el('button', { class: 'btn', type: 'button', onclick: () => fazer('pedir', { retorno: r }) }, nome)))]
}

const pintorDaEscolha = redesenhar(tela, () => [...telaDeEscolha(), ...(recado ? [el('p', { class: 'faixa', role: 'status' }, recado)] : [])])

function desenhar() {
  if (!visao) return
  document.body.classList.toggle('travada', !noAr || !visao.pronta)
  if (visao.estado !== 'liberado') {
    if (montada === 'liberado') pintorDaEscolha.esquecer()
    montada = visao.estado
    pintorDaEscolha.aplicar([visao, recado])
    return
  }
  if (montada !== 'liberado') {
    montada = 'liberado'
    ordem = ''
    tela.replaceChildren(el('div', { class: 'topo' }, titulo, sinal), faixa, lista,
      el('div', { class: 'linha' },
        el('button', { class: 'btn pequeno', type: 'button', onclick: () => fazer('salvar', {}, 'Seu retorno foi salvo.') }, 'Salvar meu retorno'),
        usar,
        el('button', { class: 'btn pequeno', type: 'button', onclick: () => confirm('Devolver o seu retorno a como estava no começo do ensaio?') && fazer('comeco', {}, 'Voltou ao começo do ensaio.') }, 'Voltar ao começo'),
        el('button', { class: 'btn pequeno', type: 'button', onclick: () => confirm('Sair deste retorno? Vai precisar liberar no Mac de novo.') && api('sair') }, 'Não sou eu')),
      rodape)
  }
  titulo.textContent = visao.nome
  sinal.textContent = !noAr ? 'sem o Mac' : visao.pronta ? 'na mesa' : 'mesa parada'
  sinal.classList.toggle('ok', noAr && visao.pronta)
  const fala = visao.fala && !visao.fala.eu ? `${visao.fala.nome} está falando com a banda.` : null
  const texto = !noAr ? 'Sem ligação com o Mac. Confira se o celular está no Wi-Fi da banda.' : visao.motivo || recado || fala
  faixa.hidden = !texto
  faixa.textContent = texto || ''
  faixa.classList.toggle('fala', Boolean(fala) && texto === fala)
  usar.disabled = !visao.salvo
  rodape.hidden = !visao.podeFalar
  botaoFalar.classList.toggle('falando', Boolean(pulso))
  botaoFalar.textContent = pulso ? 'Falando… solte pra voltar' : 'Segure pra falar com a banda'
  botaoFalar.disabled = !pulso && (!noAr || !visao.pronta || Boolean(fala))

  const fontes = [...visao.fontes].sort((a, b) => Number(b.eu) - Number(a.eu))
  const nova = fontes.map((f) => f.id).join()
  if (nova !== ordem) {
    ordem = nova
    faders.clear()
    faders.set('volume', criarFader('volume'))
    faders.get('volume').caixa.classList.add('volume')
    for (const f of fontes) faders.set(f.id, criarFader(f.id))
    lista.replaceChildren(faders.get('volume').caixa, el('p', { class: 'familia' }, 'O que eu ouço'), ...fontes.map((f) => faders.get(f.id).caixa))
  }
  faders.get('volume').atualizar({ ...visao.volume, nome: 'Volume geral', cor: 'var(--red)' })
  for (const f of fontes) faders.get(f.id).atualizar({ ...f, nome: f.eu ? `Eu (${f.nome})` : f.nome, cor: cor(f.cor) })
}

ouvir(`/api/ouvir?aparelho=${eu}`, (v) => { visao = v; noAr = true; desenhar() }, () => {
  noAr = false
  if (pulso) { clearInterval(pulso); pulso = null }
  desenhar()
})
