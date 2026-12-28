import { el, mandar, ouvir, redesenhar, paraDb, paraNivel, textoDb } from './comum.js'

const tela = document.getElementById('tela')
let visao = null
let noAr = false
let recado = null

async function fazer(acao, corpo, sucesso) {
  const r = await mandar(`mac/${acao}`, corpo)
  recado = r.erro || (typeof sucesso === 'function' ? sucesso(r) : sucesso) || null
  desenhar()
}

function qr({ linhas }) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', `0 0 ${linhas.length} ${linhas.length}`)
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', 'QR code pra abrir o retorno no celular')
  const p = document.createElementNS(ns, 'path')
  p.setAttribute('shape-rendering', 'crispEdges')
  p.setAttribute('d', linhas.flatMap((l, y) => [...l].map((c, x) => (c === '1' ? `M${x} ${y}h1v1h-1z` : ''))).join(''))
  svg.append(p)
  return el('div', { class: 'qr' }, svg)
}

const TETOS = [-12, -6, 0, 3, 6, 10]
const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const luz = (ok, sim, nao) => el('span', { class: `sinal ${ok ? 'ok' : ''}` }, ok ? sim : nao)

function escolha(rotulo, valor, opcoes, aoMudar) {
  return el('select', { 'aria-label': rotulo, onchange: (e) => aoMudar(e.target.value) },
    opcoes.map(([v, t]) => el('option', { value: v, selected: String(v) === String(valor) }, t)))
}
const comAtual = (lista, db) => (lista.includes(db) ? lista : [...lista, db].sort((a, b) => a - b)).map((d) => [d, `${d > 0 ? '+' : ''}${d} dB`])

const pintor = redesenhar(tela, montar)
const desenhar = () => { if (visao) pintor.aplicar([visao, noAr, recado]) }

function montar() {
  const v = visao
  const avisos = [
    !noAr && 'O Stryx Mesa fechou. Abra de novo pelo ícone.',
    noAr && !v.usb && 'Ligue o cabo USB da mesa neste Mac.',
    noAr && !v.lidaEm && !v.lendo && 'Ainda não achei a mesa na rede. Ligue ela no mesmo roteador deste Mac, ou entre por um minuto no Wi-Fi da própria mesa (MR18-…).',
    noAr && v.lendo && !v.lidaEm && 'Lendo a mesa…',
    noAr && v.lidaEm && !v.rede && `A mesa saiu da rede. Tudo continua funcionando pela USB, com a leitura das ${hora(v.lidaEm)}. Se alguém mexer pelo M-AIR Edit, leia de novo.`,
    recado, ...(v.recados || []),
  ].filter(Boolean)

  return [
    el('div', { class: 'topo' }, el('h1', { class: 'titulo' }, 'Stryx Mesa'),
      el('div', { class: 'linha' }, luz(v.usb, 'USB ligada', 'USB solta'), luz(v.rede, v.modelo?.nome || 'na rede', 'fora da rede'),
        v.lidaEm && el('span', { class: 'sub' }, `lida às ${hora(v.lidaEm)}`))),
    ...(avisos.length ? [el('div', { style: 'display:grid;gap:8px', role: 'status' }, avisos.map((a) => el('p', { class: 'faixa' }, a)))] : []),
    ...(v.falaPerdida ? [el('div', { class: 'faixa fala pedido' }, 'O programa fechou enquanto alguém falava. Um canal de voz pode ter ficado fora do PA.',
      el('button', { class: 'btn pequeno', type: 'button', disabled: !v.pronta, onclick: () => fazer('devolverFala', {}, 'Devolvido.') }, 'Devolver como estava'))] : []),
    ...(v.fala ? [el('p', { class: 'faixa fala' }, `${v.fala.nome} está falando com a banda.`)] : []),
    ...v.pedidos.map((p) => el('div', { class: 'cartao pedido' }, el('strong', {}, `Um celular quer usar o retorno de ${p.nome}`),
      el('div', { class: 'linha' },
        el('button', { class: 'btn principal', type: 'button', onclick: () => fazer('liberar', { id: p.id, sim: true }) }, 'Liberar'),
        el('button', { class: 'btn', type: 'button', onclick: () => fazer('liberar', { id: p.id, sim: false }) }, 'Recusar')))),
    el('div', { class: 'colunas' },
      el('section', { class: 'cartao' }, el('h2', {}, 'Celulares da banda'),
        v.qr?.url ? [el('p', { class: 'sub' }, 'No Wi-Fi do roteador, aponte a câmera:'), v.qr.linhas.length > 0 && qr(v.qr), el('p', { class: 'url' }, v.qr.url)]
          : el('p', { class: 'sub' }, 'Este Mac está sem rede. Entre no Wi-Fi do roteador da banda.')),
      el('section', { class: 'cartao' }, el('h2', {}, 'Retornos'),
        el('div', { class: 'rolar' }, el('table', {},
          el('thead', {}, el('tr', {}, ['Retorno', 'Volume', 'Limite', 'Canal de voz', 'Celular'].map((t) => el('th', {}, t)))),
          el('tbody', {}, v.retornos.map((r) => el('tr', {},
            el('td', {}, el('strong', {}, r.nome)),
            el('td', { class: 'num' }, textoDb(r.volume)),
            el('td', {}, escolha(`Limite de ${r.nome}`, Math.round(paraDb(r.teto)), comAtual(TETOS, Math.round(paraDb(r.teto))),
              (x) => fazer('configurar', { retorno: r.r, teto: paraNivel(Number(x)) }))),
            el('td', {}, escolha(`Canal de voz de ${r.nome}`, r.voz || '', [['', 'nenhum'], ...v.canais.map((c) => [c.id, `${Number(c.id.slice(2))} ${c.nome}`])],
              (x) => fazer('configurar', { retorno: r.r, voz: x }))),
            el('td', {}, r.aparelhos.length ? r.aparelhos.map((a) => el('div', { class: 'linha' }, luz(a.ligado, 'ligado', 'desligado'),
              el('button', { class: 'btn pequeno', type: 'button', onclick: () => confirm(`Tirar este celular do retorno de ${r.nome}?`) && fazer('liberar', { id: a.id, sim: false }) }, 'Tirar')))
              : el('span', { class: 'sub' }, 'nenhum'))))))),
        el('p', { class: 'sub' }, 'O limite vale pra subir. O que já estava mais alto na mesa continua como estava.'),
        el('div', { class: 'linha' }, 'Voz no botão Falar:',
          escolha('Volume da voz no botão Falar', Math.round(paraDb(v.nivelDaFala)), comAtual([-20, -15, -10, -5, 0], Math.round(paraDb(v.nivelDaFala))),
            (x) => fazer('nivelDaFala', { v: paraNivel(Number(x)) }))),
        el('div', { class: 'linha' },
          el('button', { class: 'btn', type: 'button', disabled: !v.rede || v.lendo, onclick: () => fazer('ler', {}, 'Mesa lida de novo.') }, 'Ler a mesa de novo'),
          el('button', { class: 'btn', type: 'button', disabled: !v.pronta || !v.mudados,
            onclick: () => confirm('Devolver tudo que o Stryx Mesa mudou desde que abriu?') && fazer('comeco', {}, (r) => `Voltando ${r.n} ajuste(s) ao começo.`) }, 'Voltar ao começo do ensaio')))),
  ]
}

ouvir('/api/mac/ouvir', (v) => { visao = v; noAr = true; desenhar() }, () => { noAr = false; desenhar() })
document.addEventListener('change', () => document.activeElement?.blur())
