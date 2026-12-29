import { manterAcesa } from './acordado.js'
import { cor, el, mandar, ouvir, paraDb, paraNivel, redesenhar, textoDb } from './comum.js'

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
function criarFader(fonte, acao = 'ajuste') {
  let v = 0, max = 1, travadoAte = 0, arrasto = null, indo = false, proximo = null
  const cheio = el('span', { class: 'cheio' })
  const teto = el('span', { class: 'teto' })
  const zero = el('span', { class: 'zero', 'aria-hidden': 'true' })
  const nome = el('span')
  const db = el('span', { class: 'db' })
  const pista = el('div', { class: 'pista', role: 'slider', tabindex: '0', 'aria-valuemin': '-90' }, cheio, teto, zero, el('div', { class: 'texto' }, nome, db))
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
      const r = await api(acao, { fonte, v: valor })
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

// ── Falar: um toque liga, outro desliga ──────────────────────────────
// Enquanto está ligado, o celular avisa o Mac a cada meio segundo. Se ele
// bloquear, sair da página ou perder o Wi-Fi, desliga sozinho
let pulso = null
const botaoFalar = el('button', { class: 'acao falar', type: 'button', 'aria-pressed': 'false', onclick: () => (pulso ? pararDeFalar() : comecarAFalar()) })
async function comecarAFalar() {
  if (pulso || !noAr || !visao?.pronta) return
  const bater = async (seguir) => {
    const r = await api('falar', { ligado: true, seguir })
    if (r.erro && pulso) { pararDeFalar(); avisar(r.erro) }
  }
  recado = null
  pulso = setInterval(() => bater(true), 500)
  desenhar()
  await bater(false)
  if (!pulso) api('falar', { ligado: false }) // desligou antes de a mesa abrir
}
function pararDeFalar() {
  if (!pulso) return
  clearInterval(pulso)
  pulso = null
  api('falar', { ligado: false })
  desenhar()
}
document.addEventListener('visibilitychange', () => { if (document.hidden) pararDeFalar() })
window.addEventListener('pagehide', pararDeFalar)

// ── Click: o som é um só; ligar é ouvir no meu retorno ────────────────
const botaoClick = el('button', { class: 'acao click', type: 'button', 'aria-pressed': 'false', onclick: () => fazer('click', { ligado: !visao.click.ligado }) })
const luzes = el('span', { class: 'luzes', 'aria-hidden': 'true' }, [1, 2, 3, 4].map(() => el('i')))
const bpmDoClick = el('strong', { class: 'num' })
const doUm = el('button', { class: 'btn pequeno', type: 'button', onclick: () => fazer('clickDoUm') })
const faixaDoClick = el('div', { class: 'faixa-click', hidden: true }, luzes, bpmDoClick, doUm)
let relogio = 0 // diferença entre o relógio do Mac e o deste celular
let piscando = false
function piscar() {
  const c = visao?.click
  if (!c?.tocando || !noAr) { piscando = false; for (const l of luzes.children) l.className = ''; return }
  const passo = 60000 / c.bpm
  const t = Date.now() + relogio - c.inicio
  const n = Math.max(0, Math.floor(t / passo)) % 4
  const acesa = t >= 0 && t % passo < Math.min(140, passo / 2)
  for (const [i, l] of [...luzes.children].entries()) l.className = acesa && i === n ? (i ? 'acesa' : 'acesa um') : ''
  requestAnimationFrame(piscar)
}

// ── Músicas ──────────────────────────────────────────────────────────
let lista = { versao: 0, evento: null, musicas: [] }
let buscando = false
let olhando = null // índice da música que só eu estou vendo
let verLista = false, verCifra = false
let letra = Number(localStorage.getItem('stryx-cifra-fs')) || 1
async function buscarLista(versao) {
  if (buscando || lista.versao === versao) return
  buscando = true
  try { lista = await (await fetch('/api/show')).json() } catch { /* tenta de novo no próximo aviso */ }
  buscando = false
  desenhar()
}
const possoTrocar = () => Boolean(visao?.show?.posso)
let trocouEm = 0
// Próxima e Anterior valem pra banda toda. Quem está olhando outra música
// (pela lista) anda sozinho, até voltar ou levar todos pra ela
function trocar(passo) {
  if (!noAr || !lista.musicas.length) return
  const s = visao.show
  if (possoTrocar() && olhando === null) return levarTodos(s.atual + passo)
  const i = Math.max(0, Math.min(lista.musicas.length - 1, (olhando ?? s.atual) + passo))
  olhando = i === s.atual ? null : i
  verCifra = false
  desenhar()
}
async function levarTodos(i) {
  // Pedal costuma repetir o toque: ignora o segundo
  if (!lista.musicas[i] || Date.now() - trocouEm < 400) return
  trocouEm = Date.now()
  olhando = null
  verCifra = false
  const r = await api('trocarMusica', { indice: i })
  if (r.erro) avisar(r.erro)
  else if (!r.trocou) avisar(`${visao.show.troca?.nome || 'Alguém'} já trocou.`)
}
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || visao?.estado !== 'liberado' || e.target.closest?.('button,select,input') && e.key === ' ') return
  const passo = { ArrowRight: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, PageUp: -1 }[e.key]
  if (passo) { e.preventDefault(); trocar(passo) }
})

function telaDasMusicas() {
  const s = visao.show
  const m = lista.musicas[olhando ?? s.atual]
  if (!s.total || !m) {
    return [el('p', { class: 'faixa' }, s.total ? 'Buscando as músicas…' : 'As músicas ainda não chegaram no Mac. No The Stryx, abra o evento no Mac e clique em "Levar pro show".')]
  }
  const i = olhando ?? s.atual, posso = possoTrocar() && olhando === null, anterior = lista.musicas[i - 1], proxima = lista.musicas[i + 1]
  const terminando = s.terminandoAnterior && olhando === null
  const chips = [m.tom && el('span', { class: 'tom' }, `♪ ${m.tom}`), m.bpm && el('span', { class: 'num' }, `${m.bpm} BPM`),
    m.cifra && el('button', { class: 'btn pequeno', type: 'button', 'aria-expanded': String(verCifra), onclick: () => { verCifra = !verCifra; desenhar() } }, verCifra ? 'Fechar cifra' : 'Cifra')].filter(Boolean)
  return [
    el('div', { class: 'linha espalha' },
      el('button', { class: 'btn pequeno num', type: 'button', 'aria-expanded': String(verLista), onclick: () => { verLista = !verLista; desenhar() } }, `${i + 1} de ${s.total} ▾`),
      s.troca && el('span', { class: 'sub' }, s.troca.eu ? 'você trocou' : `${s.troca.nome} trocou`)),
    el('div', { class: 'troca' },
      el('button', { class: 'btn', type: 'button', disabled: i === 0, onclick: () => trocar(-1) }, '‹ Anterior'),
      el('button', { class: `btn ${posso ? 'principal' : ''}`, type: 'button', disabled: !proxima, onclick: () => trocar(1) }, posso ? 'Próxima pra todos ›' : 'Espiar a próxima ›')),
    verLista && el('ol', { class: 'lista' }, lista.musicas.map((x, n) => [
      x.bloco && x.bloco !== lista.musicas[n - 1]?.bloco && el('li', { class: 'familia' }, x.bloco),
      el('li', {}, el('button', { class: `btn ${n === s.atual ? 'atual' : ''}`, type: 'button', onclick: () => {
        verLista = false
        verCifra = false
        olhando = n === s.atual ? null : n
        desenhar()
      } }, `${n + 1}. ${x.titulo}`))])),
    olhando !== null && el('div', { class: 'faixa' }, 'Só você está vendo esta música.', el('div', { class: 'linha', style: 'margin-top:8px' },
      el('button', { class: 'btn pequeno', type: 'button', onclick: () => { olhando = null; verCifra = false; desenhar() } }, 'Voltar pra da banda'),
      possoTrocar() && el('button', { class: 'btn pequeno', type: 'button', onclick: () => levarTodos(i) }, 'Levar todos pra esta'))),
    s.sugestao && proxima && posso && el('button', { class: 'btn principal larga', type: 'button', onclick: () => trocar(1) }, `Acabou? Passar pra ${proxima.titulo}`),
    terminando && anterior?.notas && el('div', { class: 'faixa' }, el('p', { class: 'familia' }, `Terminando · ${anterior.titulo}`), el('p', { class: 'notas' }, anterior.notas)),
    el('div', { class: 'musica' },
      el('p', { class: 'agora' }, olhando !== null ? 'Olhando' : terminando ? 'Em seguida' : 'Tocando agora'),
      el('h2', {}, m.titulo), m.artista && el('p', { class: 'artista' }, m.artista), m.cantor && el('p', { class: 'cantor' }, m.cantor),
      chips.length > 0 && el('div', { class: 'linha centro' }, chips),
      m.notas && el('p', { class: 'notas' }, m.notas)),
    verCifra && m.cifra && el('div', { class: 'cifra' }, el('div', { class: 'linha' }, 'Letra:', [['−', -0.1, 'Diminuir a letra'], ['+', 0.1, 'Aumentar a letra']].map(([t, d, r]) =>
      el('button', { class: 'btn pequeno', type: 'button', 'aria-label': r, onclick: () => { letra = Math.max(0.7, Math.min(1.6, letra + d)); localStorage.setItem('stryx-cifra-fs', letra.toFixed(1)); desenhar() } }, t))),
    el('pre', { style: `font-size:${letra}rem` }, m.cifra)),
    el('p', { class: 'proxima' }, proxima ? [el('span', { class: 'sub' }, m.emenda ? 'Próxima, emenda direto: ' : 'Próxima: '), el('strong', {}, proxima.titulo), proxima.tom && ` · ♪ ${proxima.tom}`] : 'Última música.'),
  ].filter(Boolean)
}

// ── Telas ────────────────────────────────────────────────────────────
let aba = localStorage.getItem('stryx-palco-aba') === 'retorno' ? 'retorno' : 'musicas'
let soMusicas = false // sem retorno: acompanha as músicas e pronto
const sinal = el('span', { class: 'sinal' })
const titulo = el('h1', { class: 'titulo' })
const faixa = el('p', { class: 'faixa', role: 'status', hidden: true })
const faderes = el('div', { class: 'pilha' })
const usar = el('button', { class: 'btn pequeno', type: 'button', onclick: () => fazer('usar', {}, 'Pronto, voltou o seu retorno salvo.') }, 'Usar o salvo')
const paginaDoRetorno = el('div', { class: 'pilha' }, faderes,
  el('div', { class: 'linha' },
    el('button', { class: 'btn pequeno', type: 'button', onclick: () => fazer('salvar', {}, 'Seu retorno foi salvo.') }, 'Salvar meu retorno'), usar,
    el('button', { class: 'btn pequeno', type: 'button', onclick: () => confirm('Devolver o seu retorno a como estava no começo do ensaio?') && fazer('comeco', {}, 'Voltou ao começo do ensaio.') }, 'Voltar ao começo'),
    el('button', { class: 'btn pequeno', type: 'button', onclick: () => confirm('Sair deste retorno? Vai precisar liberar no Mac de novo.') && api('sair') }, 'Não sou eu')))
const paginaDasMusicas = el('div', { class: 'pilha' })
const pintorDasMusicas = redesenhar(paginaDasMusicas, telaDasMusicas)
const abas = Object.fromEntries([['musicas', 'Músicas'], ['retorno', 'Retorno']].map(([id, t]) => [id, el('button', { class: 'aba', type: 'button', role: 'tab', onclick: () => {
  aba = id
  localStorage.setItem('stryx-palco-aba', id)
  desenhar()
  window.scrollTo(0, 0)
} }, t)]))
const acoes = el('div', { class: 'acoes' }, botaoFalar, botaoClick)
const rodape = el('div', { class: 'rodape' }, faixaDoClick, acoes, el('div', { class: 'abas-palco', role: 'tablist' }, Object.values(abas)))
let ordem = ''

function telaDeEscolha() {
  const v = visao
  const so = v.show.total > 0 && el('button', { class: 'btn', type: 'button', onclick: () => { soMusicas = true; desenhar() } }, 'Só ver as músicas')
  if (v.estado === 'esperando') {
    return [el('h1', { class: 'titulo' }, `Retorno de ${v.nome}`), el('p', {}, 'Agora é só liberar este celular no Mac.'),
      el('button', { class: 'btn', type: 'button', onclick: () => api('sair') }, 'Escolher outro nome'), so]
  }
  if (!v.retornos.length) return [el('h1', { class: 'titulo' }, 'The Stryx no palco'), el('p', {}, v.motivo || 'Esperando a mesa.'), so]
  return [el('h1', { class: 'titulo' }, 'Quem é você?'), el('p', { class: 'sub' }, 'Escolha o seu retorno. Só na primeira vez.'),
    el('div', { class: 'escolha' }, v.retornos.map(({ r, nome }) => el('button', { class: 'btn', type: 'button', onclick: () => fazer('pedir', { retorno: r }) }, nome))), so]
}

const pintorDaEscolha = redesenhar(tela, () => [...telaDeEscolha(), recado && el('p', { class: 'faixa', role: 'status' }, recado)].filter(Boolean))

function desenhar() {
  if (!visao) return
  document.body.classList.toggle('travada', !noAr || !visao.pronta)
  const liberado = visao.estado === 'liberado'
  if (visao.show.versao && visao.show.versao !== lista.versao) buscarLista(visao.show.versao)
  if (!liberado && !soMusicas) {
    if (montada === 'palco') pintorDaEscolha.esquecer()
    montada = 'escolha'
    pintorDaEscolha.aplicar([visao, recado])
    return
  }
  if (montada !== 'palco') {
    montada = 'palco'
    ordem = ''
    pintorDasMusicas.esquecer()
    tela.replaceChildren(el('div', { class: 'topo' }, titulo, sinal), avisoDaTela, faixa, paginaDasMusicas, paginaDoRetorno, rodape)
  }
  const qual = liberado ? aba : 'musicas'
  paginaDasMusicas.hidden = qual !== 'musicas'
  paginaDoRetorno.hidden = qual !== 'retorno'
  for (const [id, b] of Object.entries(abas)) { b.setAttribute('aria-selected', String(id === qual)); b.hidden = !liberado }

  titulo.textContent = qual === 'musicas' ? visao.show.evento?.nome || 'Músicas' : visao.nome
  // Pras músicas basta o Mac; a mesa só faz falta no retorno
  sinal.textContent = !noAr ? 'sem o Mac' : visao.pronta ? 'na mesa' : 'mesa parada'
  sinal.classList.toggle('ok', noAr && visao.pronta)
  const outros = visao.falando || []
  const fala = outros.length ? `${outros.length > 1 ? `${outros.slice(0, -1).join(', ')} e ${outros.at(-1)} estão` : `${outros[0]} está`} falando com a banda.`
    : visao.fita === 'tocando' ? 'A mesa está tocando a gravação, e os microfones estão desligados. Acerte o seu retorno com calma.' : visao.fita === 'gravando' ? 'Gravando a banda.' : null
  const texto = !noAr ? 'Sem ligação com o Mac. Confira se o celular está no Wi-Fi da banda.' : recado || fala || (qual === 'retorno' && visao.motivo) || null
  faixa.hidden = !texto
  faixa.textContent = texto || ''
  faixa.classList.toggle('fala', Boolean(fala) && texto === fala)
  usar.disabled = !visao.salvo
  avisoDaTela.hidden = acesa()

  // Falar e Click ficam à mão nas duas telas
  const c = visao.click
  botaoFalar.hidden = !liberado || !visao.podeFalar
  botaoFalar.classList.toggle('falando', Boolean(pulso))
  botaoFalar.setAttribute('aria-pressed', String(Boolean(pulso)))
  botaoFalar.textContent = pulso ? 'Fora do PA. Toque pra voltar' : 'Falar'
  botaoFalar.disabled = !pulso && (!noAr || !visao.pronta || visao.fita === 'tocando')
  botaoClick.hidden = !liberado
  botaoClick.setAttribute('aria-pressed', String(Boolean(c.ligado)))
  botaoClick.textContent = c.ligado ? 'Click ligado' : 'Click'
  botaoClick.title = c.motivo || ''
  botaoClick.disabled = !noAr || (!c.ligado && !c.pode)
  faixaDoClick.hidden = !c.ligado
  bpmDoClick.textContent = c.bpm ? `${c.bpm} BPM` : 'sem BPM'
  doUm.textContent = c.tocando ? 'Recomeçar do 1' : 'Começar'
  doUm.disabled = !noAr || !c.pode
  if (c.tocando && !piscando) { piscando = true; requestAnimationFrame(piscar) }

  if (qual === 'musicas') pintorDasMusicas.aplicar([visao.show, lista.versao, olhando, verLista, verCifra, letra])
  if (!liberado) return
  const fontes = [...visao.fontes].sort((a, b) => Number(b.eu) - Number(a.eu))
  const nova = [c.ligado, ...fontes.map((f) => f.id)].join()
  if (nova !== ordem) {
    ordem = nova
    faders.clear()
    faders.set('volume', criarFader('volume'))
    faders.get('volume').caixa.classList.add('volume')
    if (c.ligado) faders.set('click', criarFader('click', 'volumeDoClick'))
    for (const f of fontes) faders.set(f.id, criarFader(f.id))
    faderes.replaceChildren(faders.get('volume').caixa, ...(c.ligado ? [faders.get('click').caixa] : []), el('p', { class: 'familia espalhada' }, 'O que eu ouço', el('span', { class: 'marca-zero' }, '0 dB')), ...fontes.map((f) => faders.get(f.id).caixa))
  }
  faders.get('volume').atualizar({ ...visao.volume, nome: 'Volume geral', cor: 'var(--red)' })
  if (c.ligado) faders.get('click').atualizar({ v: c.v, max: c.max, nome: 'Click', cor: 'var(--yellow)' })
  for (const f of fontes) faders.get(f.id).atualizar({ ...f, nome: f.eu ? `Eu (${f.nome})` : f.nome, cor: cor(f.cor) })
}

// Voltou do bloqueio ou acabou de abrir: um toque qualquer segura a tela
const avisoDaTela = el('p', { class: 'sub centro-texto', hidden: true }, 'Toque na tela uma vez pra ela não apagar.')
const acesa = manterAcesa(() => desenhar())
ouvir(`/api/ouvir?aparelho=${eu}`, (v) => {
  if (visao && v.show.atual !== visao.show.atual) { if (olhando === null) verCifra = false; if (olhando === v.show.atual) olhando = null }
  if (visao && v.programa !== visao.programa) { location.reload(); return } // o Mac atualizou
  if (v.click.agora) relogio = v.click.agora - Date.now()
  visao = v
  noAr = true
  desenhar()
}, () => {
  noAr = false
  if (pulso) { clearInterval(pulso); pulso = null }
  desenhar()
})
