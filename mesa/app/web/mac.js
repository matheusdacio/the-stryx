import { el, mandar, ouvir, redesenhar, paraDb, paraNivel, textoDb } from './comum.js'

const tela = document.getElementById('tela')
let visao = null
let noAr = false
let recado = null
let aba = 'show'
let lista = { versao: 0, musicas: [] }
let micDaSala = null, micDoApito = 13, saidaDoApito = 0
let repetir = null // estourou: baixa o ganho e já grava de novo
const desmarcados = new Set()
const abertos = new Set()
let historico = { versao: null, linhas: [] }, copias = { versao: null, lista: [] }
const agora = () => Date.now()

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

function telaDoEnsaio(v) {
  return [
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

// ── Show ─────────────────────────────────────────────────────────────
async function abrirArquivo(e) {
  const f = e.target.files?.[0]
  if (!f) return
  try { await fazer('receberShow', JSON.parse(await f.text()), (r) => `${r.musicas} músicas carregadas.`) } catch { recado = 'Esse arquivo não é um show do The Stryx.'; desenhar() }
}

function telaDoShow(v) {
  const s = v.show, c = v.click
  const atual = lista.musicas[s.atual], proxima = lista.musicas[s.atual + 1]
  const arquivo = el('label', { class: 'btn' }, s.total ? 'Abrir outro arquivo de show' : 'Abrir arquivo de show', el('input', { type: 'file', accept: '.json,application/json', class: 'escondido', onchange: abrirArquivo }))
  return [el('div', { class: 'colunas' },
    el('section', { class: 'cartao' }, el('h2', {}, 'Celulares da banda'),
      v.qr?.url ? [el('p', { class: 'sub' }, 'No Wi-Fi do roteador, aponte a câmera. É a mesma tela pra músicas, retorno, Falar e click:'), v.qr.linhas.length > 0 && qr(v.qr), el('p', { class: 'url' }, v.qr.url)]
        : el('p', { class: 'sub' }, 'Este Mac está sem rede. Entre no Wi-Fi do roteador da banda.')),
    el('div', { style: 'display:grid;gap:20px' },
      el('section', { class: 'cartao' }, el('h2', {}, s.evento?.nome || 'Músicas do show'),
        !s.total && el('p', {}, 'Com internet, abra o evento no The Stryx, neste Mac, e clique em "Levar pro show". Depois não precisa mais de internet.'),
        atual && el('p', { class: 'grande' }, `${s.atual + 1} de ${s.total} · ${atual.titulo}`),
        atual && el('p', { class: 'sub' }, [atual.tom && `♪ ${atual.tom}`, atual.bpm ? `${atual.bpm} BPM` : 'sem BPM', proxima ? `próxima: ${proxima.titulo}` : 'última música'].filter(Boolean).join(' · ')),
        s.sugestao && proxima && el('p', { class: 'faixa' }, 'O som parou. Se a música acabou, passe pra próxima.'),
        atual && el('div', { class: 'linha' },
          el('button', { class: 'btn', type: 'button', disabled: s.atual === 0, onclick: () => fazer('trocarMusica', { indice: s.atual - 1 }) }, '‹ Anterior'),
          el('button', { class: 'btn principal', type: 'button', disabled: !proxima, onclick: () => fazer('trocarMusica', { indice: s.atual + 1 }) }, 'Próxima pra todos ›'),
          escolha('Ir pra música', s.atual, lista.musicas.map((x, i) => [i, `${i + 1}. ${x.titulo}`]), (x) => fazer('trocarMusica', { indice: Number(x) }))),
        el('div', { class: 'linha' }, arquivo)),
      el('section', { class: 'cartao' }, el('h2', {}, 'Quem pode trocar as músicas'),
        el('div', { class: 'linha' }, v.retornos.map((r) => el('label', { class: 'marca' }, el('input', { type: 'checkbox', checked: r.troca, onchange: (e) => fazer('configurar', { retorno: r.r, troca: e.target.checked }) }), r.nome))),
        el('p', { class: 'sub' }, 'Quem está marcado troca pra todos. Quem não está só espia, sem mexer na tela de ninguém. Este Mac sempre troca.'),
        el('label', { class: 'linha' }, el('input', { type: 'checkbox', checked: s.avisar, onchange: (e) => fazer('avisoDoFim', { avisar: e.target.checked }) }), 'Avisar quando parecer que a música acabou'),
        s.avisar && el('div', { class: 'linha' }, 'Conta como silêncio abaixo de', escolha('Limite do silêncio', s.limiar, comAtual([-55, -50, -45, -40, -35, -30], s.limiar), (x) => fazer('avisoDoFim', { limiar: Number(x) })),
          el('span', { class: 'sub num' }, `agora: ${s.nivel} dB`)),
        el('p', { class: 'sub' }, 'É só um aviso. A música nunca troca sozinha.')),
      el('section', { class: 'cartao' }, el('h2', {}, 'Click'),
        c.preparado ? [el('p', {}, c.ouvindo.length ? `Ligado no retorno de ${c.ouvindo.join(', ')}${c.tocando ? `, a ${c.bpm} BPM` : ', parado'}.` : 'Pronto. Cada um liga no próprio celular, e só ouve no próprio retorno.'),
          el('p', { class: 'sub' }, 'Só pra quem usa fone: numa caixa de retorno, o click vaza pros microfones.'),
          el('div', { class: 'linha' }, c.tocando && el('button', { class: 'btn', type: 'button', onclick: () => fazer('pararClick') }, 'Parar o click'),
            el('button', { class: 'btn', type: 'button', disabled: !v.pronta || !v.rede, onclick: () => confirm('Devolver o efeito 3 da mesa a como era? O click deixa de funcionar.') && fazer('desmontarClick', {}, 'O efeito 3 voltou a ser como era.') }, 'Tirar o click da mesa'))]
          : [el('p', {}, 'O click usa o retorno do efeito 3, com a saída pro PA fechada. Prepare uma vez, e ele fica guardado na mesa.'),
            el('div', { class: 'linha' }, el('button', { class: 'btn principal', type: 'button', disabled: !v.pronta || !v.rede, onclick: () => fazer('prepararClick', {}, 'Click pronto. O público não ouve.') }, 'Preparar o click'))])))]
}

// ── Passagem de som ──────────────────────────────────────────────────
const botao = (texto, aoClicar, { principal, desligado } = {}) =>
  el('button', { class: `btn ${principal ? 'principal' : ''}`, type: 'button', disabled: Boolean(desligado), onclick: aoClicar }, texto)

function telaDaPassagem(v) {
  const p = v.passagem
  const ocupada = !['parada', 'proposta', 'pronta'].includes(p.fase)
  const parado = !v.pronta || !v.rede || v.caixas.fase !== 'parada'
  const gravar = (n) => fazer('gravarCanal', { canal: n })
  const proximo = p.canais.find((c) => c.n > (p.canal || 0) && !c.feito)
  const marcados = p.itens.filter((i) => !desmarcados.has(`${p.canal}|${i.id}`)).map((i) => i.id)
  const falta = Math.max(0, Math.ceil(p.segundos - (agora() - p.desde) / 1000))
  const painel = {
    parada: () => [el('h2', {}, 'Um instrumento de cada vez'),
      el('p', {}, `Escolha o canal e peça pra só ele tocar, no trecho mais forte. São ${p.segundos} segundos, e a gravação começa na primeira nota.`),
      el('p', { class: 'sub' }, 'Nada muda na mesa até você aplicar. O volume no PA e nos retornos fica igual: quando o ganho muda, o resto compensa.')],
    permissao: () => [el('h2', {}, 'O Mac está pedindo pra ouvir a mesa'), el('p', {}, 'Permita o microfone na janela que abriu. É por ele que o som da mesa chega.')],
    esperando: () => [el('h2', {}, `Agora só ${p.nome}`), el('p', {}, 'Pode tocar. A gravação começa na primeira nota.')],
    gravando: () => [el('h2', {}, `Gravando ${p.nome}`), el('p', { class: 'conta num' }, `${falta} s`), el('p', { class: 'sub' }, 'No trecho mais forte, sem parar.')],
    medindo: () => [el('h2', {}, `Medindo ${p.nome}`), el('p', { class: 'sub' }, 'Já pode parar de tocar.')],
    compressor: () => [el('h2', {}, `Medindo o compressor de ${p.nome}`), el('p', {}, 'A mesa está ouvindo a gravação com o canal mudo. Leva até meio minuto.')],
    aplicando: () => [el('h2', {}, `Aplicando em ${p.nome}…`)],
    ouvindo: () => [el('h2', {}, `Tocando ${p.nome}, ${p.tocando === 'antes' ? 'como estava' : 'com os ajustes'}`), el('p', { class: 'sub' }, 'Sai pelo canal, com o mesmo volume nas duas versões.')],
    proposta: () => [
      el('h2', {}, p.itens.length ? `O que eu mudaria em ${p.nome}` : `${p.nome} já está bom`),
      el('p', { class: 'sub' }, `Pico em ${p.pico} dB. De ${p.bom[0]} a ${p.bom[1]} está bom${p.pico < p.bom[0] ? '; este chega fraco' : p.pico > p.bom[1] ? '; este está perto de estourar' : ''}.`),
      ...p.avisos.map((a) => el('p', { class: 'faixa' }, a)),
      ...p.itens.map((i) => el('label', { class: 'item' },
        el('input', { type: 'checkbox', 'aria-label': i.nome, checked: marcados.includes(i.id), onchange: (e) => { desmarcados[e.target.checked ? 'delete' : 'add'](`${p.canal}|${i.id}`); desenhar() } }),
        el('div', {}, el('strong', {}, `${i.nome}: `), `${i.antes} → `, el('strong', {}, i.depois), el('p', { class: 'sub' }, i.porque), i.detalhe && el('p', { class: 'sub num' }, i.detalhe)))),
      el('div', { class: 'linha' },
        p.itens.length > 0 && botao(p.repetir ? 'Aplicar e gravar de novo' : 'Aplicar', async () => {
          await fazer('aplicarCanal', { quais: marcados })
          if (p.repetir) repetir = p.canal
        }, { principal: true, desligado: !marcados.length || parado }),
        !p.repetir && p.itens.length > 0 && botao('Ouvir como estava', () => fazer('ouvirCanal', { qual: 'antes' }), { desligado: parado }),
        !p.repetir && p.itens.length > 0 && botao('Ouvir com os ajustes', () => fazer('ouvirCanal', { qual: 'depois' }), { desligado: parado }),
        botao('Gravar de novo', () => gravar(p.canal), { desligado: parado }),
        !p.itens.length && proximo && botao(`Próximo: ${proximo.nome}`, () => gravar(proximo.n), { principal: true, desligado: parado }))],
    pronta: () => [el('h2', {}, `${p.nome} está pronto`),
      el('div', { class: 'linha' },
        proximo && botao(`Próximo: ${proximo.nome}`, () => gravar(proximo.n), { principal: true, desligado: parado }),
        botao('Ouvir como estava', () => fazer('ouvirCanal', { qual: 'antes' }), { desligado: parado }),
        botao('Ouvir com os ajustes', () => fazer('ouvirCanal', { qual: 'depois' }), { desligado: parado }),
        botao('Desfazer', () => fazer('desfazerCanal', { canal: p.canal }), { desligado: parado }))],
  }[p.fase]()

  return [el('div', { class: 'colunas passagem' },
    el('section', { class: 'cartao' }, el('h2', {}, 'Canais'),
      el('div', { class: 'canais' }, p.canais.map((c) => el('div', { class: `canal ${c.n === p.canal ? 'atual' : ''}` },
        el('button', { type: 'button', class: 'btn pequeno', disabled: ocupada || parado, title: c.feito ? c.feito.join('\n') : null, onclick: () => gravar(c.n) }, `${c.n}${c.par ? ` e ${c.n + 1}` : ''} ${c.nome}`, c.feito ? ' ✓' : ''),
        escolha(`Instrumento do canal ${c.n}`, c.tipo, p.tipos, (x) => fazer('tipoDoCanal', { canal: c.n, tipo: x })))))),
    el('section', { class: 'cartao' }, ...(p.erro ? [el('p', { class: 'faixa', role: 'alert' }, p.erro)] : []),
      ...(!v.rede ? [el('p', { class: 'faixa' }, 'A passagem de som precisa da mesa na rede.')] : []), ...painel,
      ['esperando', 'gravando', 'ouvindo', 'compressor'].includes(p.fase) && el('div', { class: 'linha' }, botao('Parar', () => fazer('parar')))))]
}

// ── Caixas ───────────────────────────────────────────────────────────
function grafico(resposta) {
  const ns = 'http://www.w3.org/2000/svg', L = 640, A = 190, x = (i) => 34 + (i * (L - 40)) / resposta.length, y = (db) => A / 2 - (Math.max(-12, Math.min(12, db)) * (A - 40)) / 24
  const s = (t, p, texto) => { const e = document.createElementNS(ns, t); for (const [k, v] of Object.entries(p)) e.setAttribute(k, v); if (texto) e.textContent = texto; return e }
  const svg = s('svg', { viewBox: `0 0 ${L} ${A}`, role: 'img', 'aria-label': 'O que sobra e o que falta no som da sala, por frequência', class: 'grafico' })
  for (const db of [-6, 0, 6]) svg.append(s('line', { x1: 34, x2: L - 6, y1: y(db), y2: y(db), class: db ? 'grade' : 'zero' }), s('text', { x: 28, y: y(db) + 4, 'text-anchor': 'end' }, `${db > 0 ? '+' : ''}${db}`))
  resposta.forEach((r, i) => {
    const t = Math.min(y(r.db), y(0)), h = Math.max(1, Math.abs(y(r.db) - y(0)))
    svg.append(s('rect', { x: x(i) + 2, width: (L - 40) / resposta.length - 4, y: t, height: h, rx: 2, class: r.db >= 3 ? 'sobra' : 'normal' }))
    if (i % 3 === 1) svg.append(s('text', { x: x(i) + (L - 40) / resposta.length / 2, y: A - 6, 'text-anchor': 'middle' }, r.f >= 1000 ? `${String(r.f / 1000).replace('.', ',')}k` : r.f))
  })
  return svg
}

function telaDasCaixas(v) {
  const c = v.caixas
  const ocupada = c.fase !== 'parada', parado = !v.pronta || !v.rede || ocupada || !['parada', 'proposta', 'pronta'].includes(v.passagem.fase)
  const canais = v.canais.map((x) => [Number(x.id.slice(2)), `${Number(x.id.slice(2))} ${x.nome}`])
  micDaSala ??= Number(v.canais.find((x) => /over/i.test(x.nome))?.id.slice(2) || 1)
  return [
    ...(c.erro ? [el('p', { class: 'faixa', role: 'alert' }, c.erro)] : []), ...(c.aviso ? [el('p', { class: 'faixa', role: 'status' }, c.aviso)] : []),
    ...(!v.rede ? [el('p', { class: 'faixa' }, 'As caixas precisam da mesa na rede.')] : []),
    el('section', { class: 'cartao' }, el('h2', {}, 'Som das caixas na sala'),
      el('ol', { class: 'passos' }, el('li', {}, 'Ponha um microfone onde fica o público, na altura do ouvido. Um over serve.'),
        el('li', {}, 'Peça silêncio. O programa cala esse microfone nas caixas e nos retornos enquanto mede.'),
        el('li', {}, 'O ruído começa quase mudo. Aumente aos poucos, até ficar no volume de uma conversa alta.')),
      el('div', { class: 'linha' }, 'Microfone:', escolha('Microfone da sala', micDaSala, canais, (x) => { micDaSala = Number(x); desenhar() }),
        'Ruído:', botao('−', () => fazer('volumeDoRuido', { passo: -1 }), { desligado: ocupada }), el('span', { class: 'num' }, `${c.volume} dB`), botao('+', () => fazer('volumeDoRuido', { passo: 1 }), { desligado: ocupada })),
      el('div', { class: 'linha' }, botao(c.fase === 'medindo' ? 'Medindo…' : 'Tocar e medir', () => fazer('medirCaixas', { mic: micDaSala }), { principal: true, desligado: parado }),
        c.fase === 'medindo' && botao('Parar', () => fazer('parar'))),
      c.resposta && grafico(c.resposta),
      c.resposta && (c.cortes.length ? el('div', { style: 'display:grid;gap:10px' },
        el('p', {}, 'Sugiro cortar no EQ do PA: ', el('strong', {}, c.cortes.map((k) => `${k.f >= 1000 ? `${String(k.f / 1000).replace('.', ',')} kHz` : `${k.f} Hz`} em ${String(k.g).replace('.', ',')} dB`).join(', ')), '. Só corto; buraco no som se resolve mudando a caixa de lugar.'),
        el('div', { class: 'linha' }, botao('Aplicar no PA', () => fazer('aplicarCortes'), { principal: true, desligado: parado })))
        : el('p', {}, 'Nada sobrando a ponto de precisar de corte.'))),
    el('section', { class: 'cartao' }, el('h2', {}, 'Microfonia'),
      el('p', {}, 'Enquanto estiver apitando, escolha um microfone que pegue o apito e procure.'),
      el('div', { class: 'linha' }, escolha('Microfone que ouve o apito', micDoApito, canais, (x) => { micDoApito = Number(x); desenhar() }),
        botao(c.fase === 'ouvindo' ? 'Ouvindo…' : 'Procurar o apito', () => fazer('procurarApito', { canal: micDoApito }), { desligado: parado })),
      c.apito && el('div', { class: 'linha' }, el('strong', {}, `Apito em ${c.apito.f} Hz.`), 'Cortar 4 dB no',
        escolha('Onde cortar', saidaDoApito, [[0, 'PA'], ...v.retornos.map((r) => [r.r, `retorno de ${r.nome}`])], (x) => { saidaDoApito = Number(x); desenhar() }),
        botao('Cortar', () => fazer('cortarApito', { saida: saidaDoApito }), { principal: true, desligado: parado }))),
    ...(c.feitos.length ? [el('section', { class: 'cartao' }, el('h2', {}, 'Feito aqui'), el('ul', { class: 'passos' }, c.feitos.map((f) => el('li', {}, f))),
      el('div', { class: 'linha' }, botao('Desfazer o último', () => fazer('desfazerCaixas'), { desligado: parado })))] : []),
  ]
}

// ── Gravação da banda ────────────────────────────────────────────────
const relogio = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function telaDaGravacao(v) {
  const f = v.fita
  const outros = v.caixas.fase !== 'parada' || !['parada', 'proposta', 'pronta'].includes(v.passagem.fase) || ['comparando', 'devolvendo'].includes(v.copias.fase)
  const podeGravar = v.usb && v.lidaEm && f.fase === 'parada' && !outros, podeTocar = v.pronta && v.rede && f.fase === 'parada' && !outros
  const g = f.lista.find((x) => x.id === f.id)
  const nome = (x) => x.musica || 'Sem música escolhida'
  const nivel = (p, i) => el('div', { class: `nivel ${p >= -1 ? 'estourou' : p >= -7 ? 'forte' : p < -55 ? 'calado' : ''}` }, el('span', {}, f.nomes[i]), el('div', { class: 'barra' }, el('i', { style: `width:${Math.max(0, Math.min(100, ((p + 60) / 60) * 100))}%` })))
  const passo = (titulo, texto) => el('li', {}, el('strong', {}, `${titulo} `), texto)
  const usar = [passo('Antes de tudo:', 'faça a passagem de som de cada instrumento. O ganho fica gravado e não dá pra mudar depois.'),
    passo('Gravar a banda:', 'toquem uma música inteira, como no show, e clique em Parar e guardar.'),
    passo('Ouvir a gravação:', 'larguem os instrumentos. A mesa toca o que vocês gravaram, com os microfones desligados. Cada um acerta o próprio retorno no celular, e você acerta o som das caixas.'),
    passo('Ligar os microfones:', 'a gravação para, e a mesa volta a ouvir vocês. O que foi acertado continua valendo. Toquem de verdade pra conferir.')]
  const r = f.resumo
  const painel = {
    abrindo: () => [el('h2', {}, 'Abrindo a mesa…')],
    permissao: () => [el('h2', {}, 'O Mac está pedindo pra ouvir a mesa'), el('p', {}, 'Permita o microfone na janela que abriu. É por ele que o som da mesa chega.')],
    gravando: () => [el('h2', {}, 'Gravando a banda'), el('p', { class: 'conta num' }, relogio(f.t)),
      f.picos && el('div', { class: 'niveis' }, f.picos.map(nivel)),
      el('div', { class: 'linha' }, botao('Parar e guardar', () => fazer('pararGravacao'), { principal: true })), el('p', { class: 'sub' }, `Para sozinha em ${f.maximo / 60} minutos. O som da banda não muda enquanto grava.`)],
    ligando: () => [el('h2', {}, 'Desligando os microfones e abrindo a gravação…')],
    desligando: () => [el('h2', {}, 'Ligando os microfones…')],
    tocando: () => tocador(), pausada: () => tocador(),
    parada: () => [r && el('h2', {}, 'Gravado'),
      r?.estourou.length > 0 && el('p', { class: 'faixa' }, `Estourou: ${r.estourou.join(', ')}. Abaixe o ganho na passagem de som e grave de novo.`),
      r?.semSom.length > 0 && el('p', { class: 'faixa' }, `Quase sem som: ${r.semSom.join(', ')}. Se alguém tocou nesses canais, confira o cabo.`),
      r && el('div', { class: 'linha' }, botao('Ouvir a gravação', () => fazer('tocarBanda', { id: r.id }), { principal: true, desligado: !podeTocar })),
      el('h2', {}, 'Como usar'), el('ol', { class: 'passos' }, usar)],
  }[f.fase]()
  function tocador() {
    const pausada = f.fase === 'pausada', ir = (d) => () => fazer('pularBanda', { seg: f.t + d })
    return [el('h2', {}, `${pausada ? 'Pausada' : 'Tocando'}: ${g ? nome(g) : ''}`), el('p', { class: 'conta num' }, `${relogio(f.t)} `, el('span', { class: 'sub' }, `de ${relogio(f.total || 0)}`)),
      el('div', { class: 'andamento' }, el('i', { style: `width:${Math.min(100, (f.t / (f.total || 1)) * 100)}%` })),
      el('div', { class: 'linha' }, botao(pausada ? 'Continuar' : 'Pausar', () => fazer('pausarBanda')), botao('‹ 10 s', ir(-10)), botao('10 s ›', ir(10)), botao('Do começo', () => fazer('pularBanda', { seg: 0 }))),
      el('p', {}, 'Os microfones estão desligados: o que sai da mesa é a gravação. Acertem volumes, retornos, compressor, equalizador e efeitos. Tudo continua valendo quando vocês tocarem de verdade.'),
      el('p', { class: 'sub' }, 'Ela repete sozinha no fim. Mexer no ganho não faz efeito aqui, e o Playlist fica fechado enquanto ela toca.'),
      el('div', { class: 'linha' }, botao('Ligar os microfones', () => fazer('voltarMicrofones'), { principal: true }))]
  }
  return [el('div', { class: 'colunas passagem' },
    el('section', { class: 'cartao' }, el('h2', {}, 'Gravações'),
      f.fase === 'gravando' ? botao('Parar e guardar', () => fazer('pararGravacao'), { principal: true }) : botao('Gravar a banda', () => fazer('gravarBanda'), { principal: true, desligado: !podeGravar }),
      f.lista.length ? el('div', { class: 'canais rolagem' }, f.lista.map((x) => el('div', { class: `gravacao ${x.id === f.id ? 'atual' : ''}` },
        el('div', {}, el('strong', {}, nome(x)), el('p', { class: 'sub num' }, `${dia(x.em)}, ${hora(x.em)} · ${relogio(x.segundos)}`)),
        el('div', { class: 'linha' }, el('button', { class: 'btn pequeno', type: 'button', disabled: !podeTocar, 'aria-label': `Ouvir ${nome(x)} de ${hora(x.em)}`, onclick: () => fazer('tocarBanda', { id: x.id }) }, 'Ouvir a gravação'),
          el('button', { class: 'btn pequeno', type: 'button', disabled: x.id === f.id, 'aria-label': `Apagar ${nome(x)} de ${hora(x.em)}`, onclick: () => confirm(`Apagar a gravação de "${nome(x)}"? Não dá pra desfazer.`) && fazer('apagarGravacao', { id: x.id }) }, 'Apagar')))))
        : el('p', { class: 'sub' }, 'Nenhuma ainda. Cada 5 minutos ocupam uns 700 MB.')),
    el('section', { class: 'cartao' }, ...(f.erro ? [el('p', { class: 'faixa', role: 'alert' }, f.erro)] : []), ...painel))]
}

// ── Cópias e histórico ───────────────────────────────────────────────
function dia(t) {
  const d = new Date(t), dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5)
  return dias === 0 ? 'hoje' : dias === 1 ? 'ontem' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
}
async function buscarListas(v) {
  if (aba !== 'copias') return
  if (historico.versao !== v.historico) {
    historico.versao = v.historico
    const r = await mandar('mac/historico')
    if (r.linhas) historico.linhas = r.linhas
  }
  if (copias.versao !== v.copias.versao) {
    copias.versao = v.copias.versao
    const r = await mandar('mac/copias')
    if (r.lista) copias.lista = r.lista
  }
  desenhar()
}

function telaDasCopias(v) {
  const c = v.copias
  const ocupada = ['comparando', 'devolvendo'].includes(c.fase)
  const parado = !v.pronta || !v.rede || ocupada || v.caixas.fase !== 'parada' || !['parada', 'proposta', 'pronta'].includes(v.passagem.fase)
  const quando = (x) => `${dia(x.em)}, ${hora(x.em)}`
  const escolhida = copias.lista.find((x) => x.nome === c.nome)
  const marcados = c.grupos.map((g) => g.id).filter((id) => !desmarcados.has(`copia|${id}`))
  const total = c.grupos.reduce((n, g) => n + g.itens.length, 0)
  const soUm = c.grupos.some((g) => g.id === 'som' && g.itens.some((i) => i.includes(', ganho:'))) && marcados.length < c.grupos.length
  const painel = c.fase === 'comparando' ? [el('h2', {}, 'Comparando com a mesa…'), el('p', { class: 'sub' }, 'Leva uns 10 segundos. Nada muda.')]
    : c.fase === 'devolvendo' ? [el('h2', {}, 'Devolvendo…'), el('p', { class: 'sub' }, 'O que desce vai primeiro. O que sobe vai devagar.')]
      : c.fase === 'comparada' ? [
        el('h2', {}, total ? `${total} ajuste(s) diferentes da cópia de ${escolhida ? quando(escolhida) : ''}` : 'A mesa está igual a essa cópia'),
        total > 0 && el('p', { class: 'sub' }, 'Em cada linha: como está agora → como volta. Nada muda até você devolver.'),
        ...c.grupos.map((g) => el('details', { class: 'grupo', open: abertos.has(g.id), ontoggle: (e) => abertos[e.target.open ? 'add' : 'delete'](g.id) },
          el('summary', {}, el('input', { type: 'checkbox', 'aria-label': g.nome, checked: marcados.includes(g.id), onclick: (e) => e.stopPropagation(), onchange: (e) => { desmarcados[e.target.checked ? 'delete' : 'add'](`copia|${g.id}`); desenhar() } }),
            el('strong', {}, g.nome), el('span', { class: 'sub num' }, `${g.itens.length}`)),
          el('ul', { class: 'passos sub' }, g.itens.map((i) => el('li', {}, i))))),
        soUm && el('p', { class: 'faixa' }, 'Ganho e volumes andam juntos. Devolvendo só uma parte, o volume de alguém pode mudar.'),
        el('div', { class: 'linha' },
          total > 0 && botao('Devolver marcados', () => confirm('Mudar a mesa agora? Quem estiver de fone vai ouvir a diferença.') && fazer('devolverCopia', { grupos: marcados }), { principal: true, desligado: parado || !marcados.length }),
          botao(total ? 'Deixar como está' : 'Fechar', () => fazer('largarCopia')))]
        : [el('h2', {}, 'O que mudou'),
          historico.linhas.length ? el('ul', { class: 'historico rolagem' }, historico.linhas.map((l) => el('li', {}, el('span', { class: 'sub num' }, `${dia(l.em)} ${hora(l.em)}`), el('span', {}, el('strong', {}, `${l.quem}: `), l.oque))))
            : el('p', { class: 'sub' }, 'Nada ainda. Aqui aparece quem mudou o quê, inclusive o que foi mexido fora do Stryx Mesa.')]
  return [el('div', { class: 'colunas passagem' },
    el('section', { class: 'cartao' }, el('h2', {}, 'Cópias da mesa'),
      el('p', { class: 'sub' }, 'O programa guarda uma toda vez que encontra a mesa. Escolha uma pra ver o que está diferente.'),
      el('div', { class: 'linha' }, botao(c.guardando ? 'Guardando…' : 'Guardar uma agora', () => fazer('guardarCopia'), { desligado: parado || c.guardando })),
      el('div', { class: 'canais rolagem' }, copias.lista.map((x) => el('div', { class: `canal copia ${x.nome === c.nome && c.fase !== 'parada' ? 'atual' : ''}` },
        el('button', { type: 'button', class: 'btn pequeno', disabled: parado, onclick: () => fazer('compararCopia', { nome: x.nome }) }, quando(x))))),
      el('p', { class: 'sub' }, 'Devolve ganho, corte, compressor, volumes, retornos e o EQ das saídas. Não mexe em phantom, Main, nomes, EQ dos canais nem efeitos: pra isso, guarde também uma cena no M-AIR Edit.')),
    el('section', { class: 'cartao' }, ...(c.erro ? [el('p', { class: 'faixa', role: 'alert' }, c.erro)] : []),
      ...(c.aviso ? [el('p', { class: 'faixa', role: 'status' }, c.aviso)] : []),
      c.desfaz && !ocupada && el('div', { class: 'linha' }, botao('Desfazer a devolução', () => fazer('desfazerCopia'), { desligado: parado })), ...painel))]
}

// Mudou por fora: um canal, ou muitos de uma vez (cena carregada)
function avisoDoGanho(v) {
  const g = v.vigia.ganhos
  if (!g.length) return []
  const canais = g.map((x) => x.canal), um = g.length === 1
  const texto = um ? `O ganho de ${g[0].nome} mudou fora do Stryx Mesa: ${g[0].de} → ${g[0].para} dB. Ficou ${g[0].dif} dB mais ${g[0].subiu ? 'alto' : 'baixo'} pra todo mundo.`
    : `O ganho de ${g.length} canais mudou fora do Stryx Mesa: ${g.slice(0, 4).map((x) => `${x.nome} (${x.de} → ${x.para} dB)`).join(', ')}${g.length > 4 ? '…' : ''}.`
  return [el('div', { class: 'faixa pedido', role: 'alert' }, el('span', {}, texto), el('div', { class: 'linha' },
    el('button', { class: 'btn pequeno principal', type: 'button', disabled: !v.pronta || !v.rede, title: 'O ganho fica como está agora, e o PA e os retornos voltam a soar como antes.', onclick: () => fazer('compensarGanhos', { canais }) }, 'Compensar nos volumes'),
    el('button', { class: 'btn pequeno', type: 'button', disabled: !v.pronta || !v.rede, onclick: () => fazer('devolverGanhos', { canais }, um ? `Ganho de ${g[0].nome} de volta em ${g[0].de} dB.` : 'Ganhos de volta.') }, um ? `Voltar pra ${g[0].de} dB` : 'Voltar todos'),
    el('button', { class: 'btn pequeno', type: 'button', onclick: () => fazer('aceitarGanhos', { canais }) }, 'Foi de propósito')))]
}

const pintor = redesenhar(tela, montar)
const desenhar = () => { if (visao) pintor.aplicar([{ ...visao, ...(aba === 'show' ? {} : { show: 0, click: 0 }), ...(aba === 'banda' ? {} : { fita: visao.fita.semMicrofones }) }, lista.versao, historico, copias, noAr, recado, aba, micDaSala, micDoApito, saidaDoApito, [...desmarcados], visao.passagem?.fase === 'gravando' ? Math.floor(agora() / 500) : 0]) }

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
    ...(v.emAberto ? [el('div', { class: 'faixa fala pedido' }, 'O programa fechou no meio de uma fala, medição ou gravação tocando. Um canal pode ter ficado fora do lugar, ou com o microfone desligado.',
      el('button', { class: 'btn pequeno', type: 'button', disabled: !v.pronta, onclick: () => fazer('devolver', {}, 'Devolvido.') }, 'Devolver como estava'))] : []),
    ...(v.fita.semMicrofones && aba !== 'banda' ? [el('div', { class: 'faixa fala pedido' }, 'A mesa está tocando a gravação, e os microfones estão desligados.',
      el('button', { class: 'btn pequeno', type: 'button', disabled: v.fita.fase === 'ligando' || v.fita.fase === 'desligando', onclick: () => fazer('voltarMicrofones') }, 'Ligar os microfones'))] : []),
    ...avisoDoGanho(v),
    ...v.falando.map((f) => el('div', { class: 'faixa fala pedido' }, `${f.nome} está falando com a banda, fora do PA.`,
      el('button', { class: 'btn pequeno', type: 'button', 'aria-label': `Desligar o Falar de ${f.nome}`, onclick: () => fazer('desligarFala', { id: f.id }, `${f.nome} voltou pro PA.`) }, 'Desligar'))),
    ...v.pedidos.map((p) => el('div', { class: 'cartao pedido' }, el('strong', {}, `Um celular quer usar o retorno de ${p.nome}`),
      el('div', { class: 'linha' },
        el('button', { class: 'btn principal', type: 'button', onclick: () => fazer('liberar', { id: p.id, sim: true }) }, 'Liberar'),
        el('button', { class: 'btn', type: 'button', onclick: () => fazer('liberar', { id: p.id, sim: false }) }, 'Recusar')))),
    el('div', { class: 'abas', role: 'tablist' }, [['show', 'Show'], ['ensaio', 'Retornos'], ['passagem', 'Passagem de som'], ['banda', 'Gravação'], ['caixas', 'Caixas'], ['copias', 'Cópias e histórico']].map(([id, t]) =>
      el('button', { class: 'btn', type: 'button', role: 'tab', 'aria-selected': String(aba === id), onclick: () => { aba = id; desenhar(); buscarListas(visao) } }, t))),
    ...(aba === 'passagem' ? telaDaPassagem(v) : aba === 'caixas' ? telaDasCaixas(v) : aba === 'copias' ? telaDasCopias(v) : aba === 'banda' ? telaDaGravacao(v) : aba === 'show' ? telaDoShow(v) : telaDoEnsaio(v)),
  ]
}

ouvir('/api/mac/ouvir', (v) => {
  visao = v
  noAr = true
  if (v.show.versao && v.show.versao !== lista.versao) fetch('/api/show').then((r) => r.json()).then((l) => { lista = l; desenhar() }).catch(() => {})
  if (repetir && v.passagem.fase === 'pronta' && v.passagem.canal === repetir) { const n = repetir; repetir = null; fazer('gravarCanal', { canal: n }) }
  buscarListas(v)
  desenhar()
}, () => { noAr = false; desenhar() })
setInterval(() => { if (visao?.passagem?.fase === 'gravando') desenhar() }, 500) // contagem regressiva
document.addEventListener('change', () => document.activeElement?.blur())
