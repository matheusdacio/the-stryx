// Stryx Mesa: programa local que liga os celulares da banda à MR-18.
// Só módulos do Node. Celulares entram pela rede do roteador; a tela do Mac
// só abre no próprio Mac
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir, networkInterfaces } from 'node:os'
import { extname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { TIPOS as INSTRUMENTOS } from './analise.js'
import { Banda } from './banda.js'
import { Caixas } from './caixas.js'
import { Mesa } from './mesa.js'
import { Passagem } from './passagem.js'
import { RETORNOS } from './protocolo.js'
import { Som } from './som.js'
import { Usb } from './usb.js'

const AQUI = fileURLToPath(new URL('.', import.meta.url))
const TIPOS = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }
const PAGINAS = { '/': 'retorno.html', '/mac': 'mac.html' }

export function compilarPonte(pasta) {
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

export async function iniciar({ porta = 4747, pasta, comandoUsb, alvos, conferirMs, desenharQr, som, tempos }) {
  mkdirSync(pasta, { recursive: true })
  const mesa = new Mesa({ usb: new Usb(comandoUsb), pasta, alvos, conferirMs })
  const banda = new Banda(pasta, mesa)
  const passagem = new Passagem({ mesa, som, ...tempos })
  const caixas = new Caixas({ mesa, som, ...tempos })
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
  const visao = (o) => (o.mac
    ? { ...banda.visaoDoMac(conectados()), qr: endereco(), recados: recados.slice(-5), passagem: passagem.visao(), caixas: caixas.visao() }
    : banda.visaoDoCelular(o.token))
  let espera = null
  const avisar = () => {
    espera ||= setTimeout(() => {
      espera = null
      for (const o of ouvintes) o.res.write(`data: ${JSON.stringify(visao(o))}\n\n`)
    }, 60)
  }
  mesa.on('mudou', avisar)
  passagem.on('mudou', avisar)
  caixas.on('mudou', avisar)
  mesa.on('aviso', (t) => { recados.push(t); avisar() })
  const pulso = setInterval(avisar, 4000)

  const doMac = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')

  // Ações do celular. Devolvem { ok } ou { erro }
  const celular = {
    pedir: (token, { retorno }) => (RETORNOS.includes(retorno) && banda.pedir(token, retorno)
      ? { ok: true } : { erro: 'Não consegui pedir esse retorno.' }),
    ajuste: (token, { fonte, v }, a) => (Number.isFinite(v) && banda.ajustar(a.retorno, fonte, v)
      ? { ok: true } : { erro: mesa.motivo || 'Ajuste inválido.' }),
    falar: (token, { ligado, seguir }, a) => {
      if (!ligado) return { ok: mesa.soltar(token) }
      // Desligou por outro motivo (Mac, Wi-Fi ruim): não religa sem um toque
      if (seguir && mesa.fala?.quem !== token) return { erro: 'O Falar desligou. Toque de novo se ainda quiser falar.' }
      const voz = banda.canalDeVoz(a.retorno)
      return voz ? mesa.falar(voz, token, banda.dados.nivelDaFala) : { erro: 'Você ainda não tem um canal de voz.' }
    },
    salvar: (token, _, a) => { banda.guardarRetorno(a.retorno); return { ok: true } },
    usar: (token, _, a) => (banda.usarSalvo(a.retorno) ? { ok: true } : { erro: mesa.motivo || 'Nada salvo ainda.' }),
    comeco: (token, _, a) => (mesa.pronta ? { ok: true, n: mesa.voltarAoComeco(a.retorno) } : { erro: mesa.motivo }),
    sair: (token) => { mesa.soltar(token); banda.liberar(token, false); return { ok: true } },
  }
  const numeroDoCanal = (n) => {
    if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error('Canal inválido.')
    return n
  }
  const umDeCadaVez = (outra) => {
    if (outra.ocupada) throw new Error('Espere terminar o que está em andamento.')
    return true
  }
  const SEM_LIBERACAO = new Set(['pedir', 'sair'])
  // Ações da tela do Mac
  const mac = {
    liberar: ({ id, sim }) => ({ ok: banda.liberar(String(id), Boolean(sim)) }),
    configurar: ({ retorno, teto, voz }) => {
      if (!RETORNOS.includes(retorno)) return { erro: 'Retorno inválido.' }
      if (voz && !/^ch(0[1-9]|1[0-6])$/.test(voz)) return { erro: 'Canal inválido.' }
      banda.configurar(retorno, { teto: Number.isFinite(teto) ? teto : undefined, voz })
      return { ok: true }
    },
    nivelDaFala: ({ v }) => {
      if (!Number.isFinite(v)) return { erro: 'Nível inválido.' }
      banda.dados.nivelDaFala = Math.max(0.25, Math.min(0.75, v))
      banda.salvar()
      return { ok: true }
    },
    ler: async () => (mesa.naRede && await mesa.ler() ? { ok: true } : { erro: 'Não achei a mesa na rede.' }),
    comeco: () => (mesa.pronta ? { ok: true, n: mesa.voltarAoComeco() } : { erro: mesa.motivo }),
    desligarFala: () => ({ ok: mesa.soltar() }),
    devolver: () => ({ ok: mesa.devolverEmAberto() }),
    // Demoram: respondem na hora e o andamento vai pela tela
    ...Object.fromEntries(Object.entries({
      gravarCanal: ({ canal }) => umDeCadaVez(caixas) && passagem.comecar(numeroDoCanal(canal)),
      ouvirCanal: ({ qual }) => umDeCadaVez(caixas) && passagem.ouvir(qual === 'depois' ? 'depois' : 'antes'),
      aplicarCanal: ({ quais }) => umDeCadaVez(caixas) && passagem.aplicar(Array.isArray(quais) ? quais : []),
      desfazerCanal: ({ canal }) => umDeCadaVez(caixas) && passagem.desfazer(numeroDoCanal(canal)),
      medirCaixas: ({ mic }) => umDeCadaVez(passagem) && caixas.medir(numeroDoCanal(mic)),
      aplicarCortes: () => umDeCadaVez(passagem) && caixas.aplicarCortes(),
      procurarApito: ({ canal }) => umDeCadaVez(passagem) && caixas.procurarApito(numeroDoCanal(canal)),
      cortarApito: ({ saida }) => umDeCadaVez(passagem) && caixas.cortarApito([0, ...RETORNOS].includes(saida) ? saida : 0),
      desfazerCaixas: () => umDeCadaVez(passagem) && caixas.desfazer(),
    }).map(([nome, fazer]) => [nome, async (corpo) => {
      const falhou = (async () => { await fazer(corpo) })().then(() => null, (e) => e.message)
      const erro = await Promise.race([falhou, new Promise((ok) => setTimeout(ok, 30))])
      return erro ? { erro } : { ok: true }
    }])),
    tipoDoCanal: ({ canal, tipo }) => {
      if (!Object.hasOwn(INSTRUMENTOS, tipo)) return { erro: 'Instrumento inválido.' }
      passagem.tipos[numeroDoCanal(canal)] = tipo
      return { ok: true }
    },
    fecharCanal: () => { if (!passagem.ocupada) passagem.zerar(); return { ok: true } },
    volumeDoRuido: ({ passo }) => { caixas.mudarVolume(passo > 0 ? 3 : -3); return { ok: true } },
    parar: () => { som.parar(); return { ok: true } },
  }

  const responder = (res, codigo, corpo) => {
    res.writeHead(codigo, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(corpo))
  }
  const lerCorpo = (req) => new Promise((ok, erro) => {
    let t = ''
    req.on('data', (d) => { t += d; if (t.length > 20000) { erro(new Error('grande demais')); req.destroy() } })
    req.on('end', () => { try { ok(JSON.parse(t || '{}')) } catch (e) { erro(e) } })
    req.on('error', erro)
  })

  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const token = req.headers['x-aparelho'] || url.searchParams.get('aparelho') || ''
    const ehMac = url.pathname === '/mac' || url.pathname.startsWith('/api/mac/')
    if (ehMac && !doMac(req)) return responder(res, 403, { erro: 'Essa tela só abre no Mac ligado na mesa.' })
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
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        // Um site qualquer aberto no celular não consegue mandar este cabeçalho
        if (req.headers['x-stryx'] !== '1') return responder(res, 403, { erro: 'Pedido recusado.' })
        const acao = url.pathname.split('/').pop()
        const corpo = await lerCorpo(req)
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
      if (!res.headersSent) responder(res, 400, { erro: 'Pedido inválido.' })
      if (!(e instanceof SyntaxError)) console.error(e)
    }
  })
  await new Promise((ok, erro) => servidor.once('error', erro).listen(porta, '0.0.0.0', ok))

  const fechar = async () => {
    clearInterval(pulso)
    clearTimeout(espera)
    for (const o of ouvintes) o.res.end()
    servidor.close()
    if (passagem.ocupada || caixas.ocupada) som.parar()
    await mesa.fechar()
  }
  return { mesa, banda, passagem, caixas, servidor, fechar, porta: servidor.address().port }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pasta = process.env.STRYX_PASTA || join(homedir(), 'Library', 'Application Support', 'Stryx Mesa')
  mkdirSync(pasta, { recursive: true })
  const ponte = compilarPonte(pasta)
  const desenharQr = (t) => execFileSync(ponte, ['qr', t], { encoding: 'utf8' }).trim().split('\n')
  const porta = Number(process.env.STRYX_PORTA) || 4747
  try {
    const app = await iniciar({ porta, pasta, comandoUsb: [ponte], desenharQr, som: new Som(ponte, pasta) })
    const local = `http://localhost:${app.porta}/mac`
    console.log(`\nStryx Mesa ligado.\n  Tela do Mac: ${local}\n  Pra fechar: Ctrl+C nesta janela\n`)
    if (!process.env.STRYX_SEM_ABRIR) spawn('open', [local], { stdio: 'ignore' })
    let saindo = false
    for (const sinal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(sinal, async () => { if (!saindo) { saindo = true; await app.fechar(); process.exit(0) } })
    }
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? 'O Stryx Mesa já está aberto em outra janela.' : e)
    process.exit(1)
  }
}
