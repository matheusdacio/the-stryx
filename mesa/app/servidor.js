// Stryx Mesa: programa local que liga os celulares da banda à MR-18.
// Só módulos do Node. Celulares entram pela rede do roteador; a tela do Mac
// só abre no próprio Mac
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { extname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { TIPOS as INSTRUMENTOS } from './analise.js'
import { Banda } from './banda.js'
import { Caixas } from './caixas.js'
import { Click } from './click.js'
import { Copias } from './copias.js'
import { Fita } from './fita.js'
import { Historico } from './historico.js'
import { Mesa } from './mesa.js'
import { nomeador } from './nomes.js'
import { Passagem } from './passagem.js'
import { FONTES, RETORNOS, envio, envioDoClick, paraDb, paraNivel, volume } from './protocolo.js'
import { Show } from './show.js'
import { Som, abrirClick } from './som.js'
import { Usb } from './usb.js'
import { Vigia } from './vigia.js'

const AQUI = fileURLToPath(new URL('.', import.meta.url))
const TIPOS = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }
const PAGINAS = { '/': 'palco.html', '/mac': 'mac.html' }
// Só o The Stryx pode mandar o show pra cá, e só de dentro deste Mac
const DO_STRYX = /^(https:\/\/matheusdacio\.github\.io|http:\/\/localhost:(5173|4173))$/

// Muda a cada versão: o celular recarrega sozinho quando o Mac atualiza
const PROGRAMA = String(Math.max(...readdirSync(join(AQUI, 'web')).map((f) => Math.round(statSync(join(AQUI, 'web', f)).mtimeMs))))

export function compilarPonte(pasta) {
  // O aplicativo do Mac já traz ela pronta
  if (process.env.STRYX_PONTE) return process.env.STRYX_PONTE
  const fonte = join(AQUI, 'usb', 'ponte.swift')
  const pronta = join(pasta, 'ponte')
  if (!existsSync(pronta) || statSync(pronta).mtimeMs < statSync(fonte).mtimeMs) {
    console.log('Preparando a ligação USB (só na primeira vez)…')
    execFileSync('swiftc', ['-O', '-o', pronta, fonte], { stdio: 'inherit' })
  }
  return pronta
}

const meuIp = () => {
  const ips = Object.entries(networkInterfaces())
    .flatMap(([nome, r]) => (r || []).filter((x) => x.family === 'IPv4' && !x.internal).map((x) => ({ nome, ip: x.address })))
  const privado = ips.filter(({ ip }) => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
  return (privado.find(({ nome }) => nome.startsWith('en')) || privado[0] || ips[0])?.ip || null
}

export async function iniciar({ porta = 4747, pasta, comandoUsb, alvos, conferirMs, calma, desenharQr, som, tempos, click: abrirOClick, outroAberto }) {
  mkdirSync(pasta, { recursive: true })
  const mesa = new Mesa({ usb: new Usb(comandoUsb), pasta, alvos, conferirMs, calma })
  const banda = new Banda(pasta, mesa)
  const descrever = nomeador(banda)
  const historico = new Historico({ pasta, juntarMs: tempos?.juntarMs })
  const vigia = new Vigia({ mesa, historico, descrever, outroAberto, aCadaMs: tempos?.olharMs })
  const copias = new Copias({ mesa, banda, pasta, descrever })
  const passagem = new Passagem({ mesa, som, ...tempos, avisosDe: (canal) => {
    const x = vigia.subiu(canal)
    return x ? [`O ganho deste canal ${x > 0 ? 'subiu' : 'desceu'} fora do Stryx Mesa. Se aplicar agora, o volume continua ${x > 0 ? 'alto' : 'baixo'} como está. Resolva primeiro o aviso do topo e grave de novo.`] : []
  } })
  const caixas = new Caixas({ mesa, som, ...tempos })
  const show = new Show({ pasta, mesa, tempos: tempos?.show })
  const click = new Click({ mesa, pasta, abrir: abrirOClick })
  const fita = new Fita({ mesa, som, pasta, musica: () => show.atual?.titulo })
  mesa.assinarMedidor(1)
  show.on('musica', () => click.musica(show.atual?.bpm))
  click.musica(show.atual?.bpm)
  const ouvintes = new Set() // { res, token, mac }
  const recados = []

  const conectados = () => new Set([...ouvintes].map((o) => o.token).filter(Boolean))
  let qr = { url: null, linhas: [] }
  const endereco = () => {
    const ip = meuIp()
    const url = ip && `http://${ip}:${servidor.address()?.port ?? porta}`
    if (url !== qr.url) qr = { url, linhas: url && desenharQr ? desenharQr(url) : [] }
    return qr
  }
  const nomeDoAparelho = (t) => { const a = banda.aparelho(t); return a ? banda.nomeDoRetorno(a.retorno) : 'Alguém' }
  const showPara = (token) => {
    const v = show.visao(nomeDoAparelho)
    const posso = !token || banda.podeTrocar(token)
    return { ...v, posso, troca: v.troca && { ...v.troca, eu: Boolean(token) && show.troca.quem === token }, sugestao: posso && show.sugestao }
  }
  const clickPara = (token) => {
    const a = banda.aparelho(token)
    if (!a?.liberado) return { pode: false, motivo: null, ligado: false }
    const e = envioDoClick(a.retorno)
    const v = click.visao(token)
    return v.ligado ? { ...v, v: mesa.alvos.get(e) ?? mesa.valores.get(e) ?? 0, max: Math.max(banda.teto(a.retorno), 0.75) } : v
  }
  const visao = (o) => (o.mac
    ? { ...banda.visaoDoMac(conectados()), qr: endereco(), recados: recados.slice(-5), passagem: passagem.visao(), caixas: caixas.visao(), copias: copias.visao(), fita: fita.visao(), vigia: vigia.visao(), historico: historico.versao, show: { ...showPara(null), limiar: show.dados.limiar, avisar: show.dados.avisar, nivel: Math.round(show.nivel ?? -90) }, click: { ...click.visao(null), ouvindo: [...new Set(click.ligados.values())].map((r) => banda.nomeDoRetorno(r)) } }
    : { programa: PROGRAMA, ...banda.visaoDoCelular(o.token), fita: fita.semMicrofones ? 'tocando' : fita.fase === 'gravando' ? 'gravando' : null, show: showPara(o.token), click: clickPara(o.token) })
  let espera = null
  const avisar = () => {
    espera ||= setTimeout(() => {
      espera = null
      for (const o of ouvintes) o.res.write(`data: ${JSON.stringify(visao(o))}\n\n`)
    }, 60)
  }
  mesa.on('mudou', avisar)
  passagem.on('mudou', avisar)
  show.on('mudou', avisar)
  click.on('mudou', avisar)
  for (const x of [caixas, copias, vigia, historico, fita]) x.on('mudou', avisar)
  passagem.on('feito', ({ canal, texto, ganho }) => { historico.registrar('Mac', texto); if (ganho) vigia.esquecer([canal]) })
  fita.on('feito', ({ texto }) => historico.registrar('Mac', texto))
  caixas.on('feito', ({ texto }) => historico.registrar('Mac', texto))
  copias.on('feito', ({ texto, canais }) => {
    historico.registrar('Mac', texto)
    vigia.esquecer(canais)
    for (const c of canais) delete passagem.feitos[c] // o "Desfazer" de lá já não vale
    passagem.zerar() // nem a proposta, medida com os valores de antes
  })
  mesa.on('aviso', (t) => { recados.push(t); avisar() })
  const pulso = setInterval(avisar, 4000)

  const doMac = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')

  const nivelDe = (e) => mesa.falaDe(e)?.salvo.get(e) ?? mesa.alvos.get(e) ?? mesa.valores.get(e) ?? 0

  // Ações do celular. Devolvem { ok } ou { erro }
  const celular = {
    pedir: (token, { retorno }) => (RETORNOS.includes(retorno) && banda.pedir(token, retorno)
      ? { ok: true } : { erro: 'Não consegui pedir esse retorno.' }),
    ajuste: (token, { fonte, v }, a) => {
      const e = fonte === 'volume' ? volume(a.retorno) : FONTES.some((f) => f.id === fonte) ? mesa.principal(envio(fonte, a.retorno)) : null
      if (e && mesa.emprestado(e)) return { erro: 'Este volume volta quando a gravação parar.' }
      const antes = e && nivelDe(e)
      if (!e || !Number.isFinite(v) || !banda.ajustar(a.retorno, fonte, v)) return { erro: mesa.motivo || 'Ajuste inválido.' }
      const d = descrever(e)
      historico.mudou(banda.nomeDoRetorno(a.retorno), e, d.nome, d.texto(antes), d.texto(nivelDe(e)))
      return { ok: true }
    },
    falar: (token, { ligado, seguir }, a) => {
      if (!ligado) return { ok: mesa.soltar(token) }
      if (fita.semMicrofones) return { erro: 'Os microfones estão desligados enquanto a gravação toca.' }
      // Desligou por outro motivo (Mac, Wi-Fi ruim): não religa sem um toque
      if (seguir && !mesa.falas.has(token)) return { erro: 'O Falar desligou. Toque de novo se ainda quiser falar.' }
      const voz = banda.canalDeVoz(a.retorno)
      return voz ? mesa.falar(voz, token, banda.dados.nivelDaFala) : { erro: 'Você ainda não tem um canal de voz.' }
    },
    salvar: (token, _, a) => { banda.guardarRetorno(a.retorno); return { ok: true } },
    usar: (token, _, a) => {
      if (!banda.usarSalvo(a.retorno)) return { erro: mesa.motivo || 'Nada salvo ainda.' }
      historico.registrar(banda.nomeDoRetorno(a.retorno), 'Usou o retorno salvo')
      return { ok: true }
    },
    comeco: (token, _, a) => {
      if (!mesa.pronta) return { erro: mesa.motivo }
      const n = mesa.voltarAoComeco(a.retorno)
      historico.registrar(banda.nomeDoRetorno(a.retorno), `Voltou o retorno ao começo do ensaio (${n} ajustes)`)
      return { ok: true, n }
    },
    sair: (token) => { largar(token); return { ok: true } },
    trocarMusica: (token, { indice }) => (banda.podeTrocar(token) ? trocar(indice, token) : { erro: 'Aqui você só espia. Quem troca as músicas foi escolhido no Mac.' }),
    click: (token, { ligado }, a) => {
      if (ligado) click.ligar(token, a.retorno, Math.min(banda.dados.clicks[a.retorno] ?? paraNivel(-10), Math.max(banda.teto(a.retorno), 0.75)))
      else click.desligar(token)
      return { ok: true }
    },
    clickDoUm: (token) => {
      if (!click.ligados.has(token)) return { erro: 'Ligue o click primeiro.' }
      click.comecar()
      return { ok: true }
    },
    volumeDoClick: (token, { v }, a) => {
      if (!Number.isFinite(v) || !click.ligados.has(token)) return { erro: 'Ligue o click primeiro.' }
      const x = Math.max(0, Math.min(v, Math.max(banda.teto(a.retorno), 0.75)))
      banda.dados.clicks[a.retorno] = x
      banda.salvar()
      return mesa.levar(envioDoClick(a.retorno), x) ? { ok: true } : { erro: mesa.motivo }
    },
  }
  const numeroDoCanal = (n) => {
    if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error('Canal inválido.')
    return n
  }
  const umDeCadaVez = () => {
    if ([passagem, caixas, copias, fita].some((x) => x.ocupada)) throw new Error(fita.semMicrofones ? 'Ligue os microfones primeiro, na aba Gravação.' : 'Espere terminar o que está em andamento.')
    return true
  }
  const trocar = (indice, quem) => {
    const r = show.ir(indice, quem)
    return r ? { ok: true, trocou: r === 'trocou' } : { erro: 'Não tem essa música.' }
  }
  const largar = (token) => {
    mesa.soltar(token)
    click.desligar(token)
    banda.liberar(token, false)
  }
  const SEM_LIBERACAO = new Set(['pedir', 'sair'])
  // Ações da tela do Mac
  const mac = {
    liberar: ({ id, sim }) => {
      if (sim) return { ok: banda.liberar(String(id), true) }
      largar(String(id))
      return { ok: true }
    },
    receberShow: (corpo) => {
      const n = show.receber(corpo)
      return { ok: true, musicas: n, endereco: `http://${hostname().replace(/\.local$/, '')}.local:${servidor.address().port}` }
    },
    trocarMusica: ({ indice }) => trocar(indice, null),
    avisoDoFim: ({ avisar: sim, limiar }) => {
      if (typeof sim === 'boolean') show.dados.avisar = sim
      if (Number.isFinite(limiar)) show.dados.limiar = Math.max(-70, Math.min(-15, limiar))
      show.esquecer()
      show.salvar()
      return { ok: true }
    },
    prepararClick: async () => { await click.preparar(); historico.registrar('Mac', 'Click preparado'); return { ok: true } },
    desmontarClick: async () => { await click.desmontar(); historico.registrar('Mac', 'Click tirado da mesa'); return { ok: true } },
    pararClick: () => { click.parar(); return { ok: true } },
    configurar: ({ retorno, teto, voz, troca }) => {
      if (!RETORNOS.includes(retorno)) return { erro: 'Retorno inválido.' }
      if (voz && !/^ch(0[1-9]|1[0-6])$/.test(voz)) return { erro: 'Canal inválido.' }
      if (Number.isFinite(teto) && teto !== banda.teto(retorno)) historico.registrar('Mac', `Limite de ${banda.nomeDoRetorno(retorno)}: ${Math.round(paraDb(teto))} dB`)
      banda.configurar(retorno, { teto: Number.isFinite(teto) ? teto : undefined, voz, troca })
      return { ok: true }
    },
    nivelDaFala: ({ v }) => {
      if (!Number.isFinite(v)) return { erro: 'Nível inválido.' }
      banda.dados.nivelDaFala = Math.max(0.25, Math.min(0.75, v))
      banda.salvar()
      return { ok: true }
    },
    ler: async () => (mesa.naRede && await mesa.ler() ? { ok: true } : { erro: 'Não achei a mesa na rede.' }),
    comeco: () => {
      if (!mesa.pronta) return { erro: mesa.motivo }
      const n = mesa.voltarAoComeco()
      historico.registrar('Mac', `Voltou tudo ao começo do ensaio (${n} ajustes)`)
      return { ok: true, n }
    },
    historico: () => ({ ok: true, linhas: historico.linhas.slice(-100).reverse() }),
    copias: () => ({ ok: true, lista: copias.lista() }),
    guardarCopia: () => {
      if (!mesa.naRede || !mesa.pronta) return { erro: 'Pra guardar uma cópia, a mesa precisa estar na rede.' }
      if (!mesa.copiando) mesa.guardarCopia()
      return { ok: true }
    },
    largarCopia: () => { copias.largar(); return { ok: true } },
    aceitarGanhos: ({ canais }) => { vigia.esquecer((Array.isArray(canais) ? canais : []).map(numeroDoCanal)); return { ok: true } },
    desligarFala: ({ id }) => ({ ok: mesa.soltar(id ? String(id) : undefined) }),
    devolver: () => ({ ok: mesa.devolverEmAberto() }),
    // Demoram: respondem na hora e o andamento vai pela tela
    ...Object.fromEntries(Object.entries({
      gravarBanda: () => umDeCadaVez() && fita.gravar(),
      tocarBanda: ({ id }) => { umDeCadaVez(); click.parar(); return fita.tocar(String(id)) },
      gravarCanal: ({ canal }) => umDeCadaVez() && passagem.comecar(numeroDoCanal(canal)),
      ouvirCanal: ({ qual }) => umDeCadaVez() && passagem.ouvir(qual === 'depois' ? 'depois' : 'antes'),
      aplicarCanal: ({ quais }) => umDeCadaVez() && passagem.aplicar(Array.isArray(quais) ? quais : []),
      desfazerCanal: ({ canal }) => umDeCadaVez() && passagem.desfazer(numeroDoCanal(canal)),
      medirCaixas: ({ mic }) => umDeCadaVez() && caixas.medir(numeroDoCanal(mic)),
      aplicarCortes: () => umDeCadaVez() && caixas.aplicarCortes(),
      procurarApito: ({ canal }) => umDeCadaVez() && caixas.procurarApito(numeroDoCanal(canal)),
      cortarApito: ({ saida }) => umDeCadaVez() && caixas.cortarApito([0, ...RETORNOS].includes(saida) ? saida : 0),
      desfazerCaixas: () => umDeCadaVez() && caixas.desfazer(),
      devolverGanhos: ({ canais }) => umDeCadaVez() && vigia.devolver((Array.isArray(canais) ? canais : []).map(numeroDoCanal)).then(() => passagem.zerar()),
      compensarGanhos: async ({ canais }) => {
        umDeCadaVez()
        const naoCoube = await vigia.compensar((Array.isArray(canais) ? canais : []).map(numeroDoCanal))
        passagem.zerar()
        if (naoCoube.length) { recados.push(`Alguns volumes já estão no máximo e ficaram mais baixos que antes: ${naoCoube.join(', ')}.`); avisar() }
      },
      compararCopia: ({ nome }) => umDeCadaVez() && copias.comparar(nome),
      devolverCopia: ({ grupos }) => umDeCadaVez() && copias.devolver(Array.isArray(grupos) ? grupos : []),
      desfazerCopia: () => umDeCadaVez() && copias.desfazer(),
    }).map(([nome, fazer]) => [nome, async (corpo) => {
      const falhou = (async () => { await fazer(corpo) })().then(() => null, (e) => e.message)
      const erro = await Promise.race([falhou, new Promise((ok) => setTimeout(ok, 30))])
      return erro ? { erro } : { ok: true }
    }])),
    pararGravacao: () => { fita.parar(); return { ok: true } },
    pausarBanda: async () => { if (fita.fase === 'pausada') await fita.continuar(); else fita.pausar(); return { ok: true } },
    pularBanda: ({ seg }) => { if (fita.semMicrofones && Number.isFinite(seg)) fita.pular(seg); return { ok: true } },
    voltarMicrofones: () => { fita.microfones(); return { ok: true } },
    apagarGravacao: ({ id }) => { fita.apagar(String(id)); return { ok: true } },
    tipoDoCanal: ({ canal, tipo }) => {
      if (!Object.hasOwn(INSTRUMENTOS, tipo)) return { erro: 'Instrumento inválido.' }
      passagem.tipos[numeroDoCanal(canal)] = tipo
      return { ok: true }
    },
    fecharCanal: () => { if (!passagem.ocupada) passagem.zerar(); return { ok: true } },
    volumeDoRuido: ({ passo }) => { caixas.mudarVolume(passo > 0 ? 3 : -3); return { ok: true } },
    parar: () => { if (!fita.ocupada) som.parar(); return { ok: true } },
  }

  const responder = (res, codigo, corpo) => {
    res.writeHead(codigo, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(corpo))
  }
  const lerCorpo = (req, limite = 20000) => new Promise((ok, erro) => {
    let t = ''
    req.on('data', (d) => { t += d; if (t.length > limite) { erro(new Error('grande demais')); req.destroy() } })
    req.on('end', () => { try { ok(JSON.parse(t || '{}')) } catch (e) { erro(e) } })
    req.on('error', erro)
  })

  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const token = req.headers['x-aparelho'] || url.searchParams.get('aparelho') || ''
    const ehMac = url.pathname === '/mac' || url.pathname.startsWith('/api/mac/')
    if (ehMac && !doMac(req)) return responder(res, 403, { erro: 'Essa tela só abre no Mac ligado na mesa.' })
    if (url.pathname === '/api/mac/receberShow' && DO_STRYX.test(req.headers.origin || '')) {
      res.setHeader('access-control-allow-origin', req.headers.origin)
      res.setHeader('vary', 'origin')
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-headers': 'content-type,x-stryx', 'access-control-allow-methods': 'POST',
          'access-control-allow-private-network': 'true', 'access-control-allow-local-network': 'true' })
        return res.end()
      }
    }
    try {
      if (req.method === 'GET' && (url.pathname === '/api/ouvir' || url.pathname === '/api/mac/ouvir')) {
        if (!ehMac && !/^[a-f0-9]{32}$/.test(token)) return responder(res, 400, { erro: 'Aparelho sem identificação.' })
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
        const o = { res, token: ehMac ? null : token, mac: ehMac }
        ouvintes.add(o)
        res.write(`data: ${JSON.stringify(visao(o))}\n\n`)
        avisar()
        req.on('close', () => { ouvintes.delete(o); avisar() })
        return
      }
      if (req.method === 'GET' && url.pathname === '/api/show') return responder(res, 200, show.lista())
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        // Um site qualquer aberto no celular não consegue mandar este cabeçalho
        if (req.headers['x-stryx'] !== '1') return responder(res, 403, { erro: 'Pedido recusado.' })
        const acao = url.pathname.split('/').pop()
        const corpo = await lerCorpo(req, acao === 'receberShow' ? 8e6 : 20000)
        if (ehMac) {
          if (!Object.hasOwn(mac, acao)) return responder(res, 404, { erro: 'Não conheço.' })
          const r = await mac[acao](corpo)
          avisar()
          return responder(res, r.erro ? 409 : 200, r)
        }
        if (!Object.hasOwn(celular, acao) || !/^[a-f0-9]{32}$/.test(token)) return responder(res, 404, { erro: 'Não conheço.' })
        const a = banda.aparelho(token)
        if (!SEM_LIBERACAO.has(acao) && !a?.liberado) return responder(res, 403, { erro: 'Falta liberar no Mac.' })
        const r = celular[acao](token, corpo, a)
        avisar()
        return responder(res, r.erro ? 409 : 200, r)
      }
      const arquivo = PAGINAS[url.pathname] || (/^\/[a-z]+\.(css|js|svg)$/.test(url.pathname) ? url.pathname.slice(1) : null)
      const caminho = arquivo && join(AQUI, 'web', arquivo)
      if (req.method !== 'GET' || !caminho || !existsSync(caminho)) return responder(res, 404, { erro: 'Não achei.' })
      res.writeHead(200, { 'content-type': `${TIPOS[extname(caminho)]}; charset=utf-8`, 'cache-control': 'no-cache' })
      res.end(readFileSync(caminho))
    } catch (e) {
      const nosso = e instanceof Error && e.constructor === Error
      if (!res.headersSent) responder(res, nosso ? 409 : 400, { erro: nosso ? e.message : 'Pedido inválido.' })
      if (!nosso && !(e instanceof SyntaxError)) console.error(e)
    }
  })
  await new Promise((ok, erro) => servidor.once('error', erro).listen(porta, '0.0.0.0', ok))

  const fechar = async () => {
    clearInterval(pulso)
    clearTimeout(espera)
    for (const o of ouvintes) o.res.end()
    servidor.close()
    if (passagem.ocupada || caixas.ocupada) som.parar()
    click.fechar()
    vigia.fechar()
    await fita.fechar()
    historico.anotar()
    await mesa.fechar()
  }
  return { mesa, banda, passagem, caixas, copias, vigia, historico, fita, show, click, servidor, fechar, porta: servidor.address().port }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pasta = process.env.STRYX_PASTA || join(homedir(), 'Library', 'Application Support', 'Stryx Mesa')
  mkdirSync(pasta, { recursive: true })
  const ponte = compilarPonte(pasta)
  const desenharQr = (t) => execFileSync(ponte, ['qr', t], { encoding: 'utf8' }).trim().split('\n')
  const porta = Number(process.env.STRYX_PORTA) || 4747
  const outroAberto = () => new Promise((ok) => execFile('pgrep', ['-x', 'M-AIR-Edit'], (e) => ok(!e)))
  try {
    const app = await iniciar({ porta, pasta, comandoUsb: [ponte], desenharQr, som: new Som(ponte, pasta), click: abrirClick(ponte), outroAberto })
    const local = `http://localhost:${app.porta}/mac`
    console.log(`\nStryx Mesa ligado.\n  Tela do Mac: ${local}\n  Pra fechar: Ctrl+C nesta janela\n`)
    if (!process.env.STRYX_SEM_ABRIR) spawn('open', [local], { stdio: 'ignore' })
    let saindo = false
    const sair = async () => { if (!saindo) { saindo = true; await app.fechar(); process.exit(0) } }
    for (const sinal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sinal, sair)
    // O aplicativo do Mac segura esta ponta: se ele cair, não fica um
    // programa solto mandando na mesa
    if (process.env.STRYX_PONTE) process.stdin.on('end', sair).resume()
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? 'O Stryx Mesa já está aberto em outra janela.' : e)
    process.exit(1)
  }
}
