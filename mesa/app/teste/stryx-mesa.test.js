// node --test mesa/app/teste/*.test.js
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import dgram from 'node:dgram'
import { mkdtempSync, readdirSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { alvosDaRede, proximoPasso } from '../mesa.js'
import * as p from '../protocolo.js'
import { iniciar } from '../servidor.js'
import { real } from '../regulagem.js'
import { Simulada, SomFalso, clickFalso } from './simulada.js'

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms))
async function ate(cond, ms = 6000, oque = 'condição') {
  for (const fim = Date.now() + ms; Date.now() < fim;) { if (await cond()) return; await espera(20) }
  assert.fail(`não aconteceu: ${oque}`)
}
const perto = (a, b, t = 0.002) => a === b || Math.abs(a - b) <= t

const doClick = []
let sim, som, app, pasta, usb, clienteUsb, base
const T1 = 'a'.repeat(32)
const T2 = 'b'.repeat(32)
async function api(caminho, corpo = {}, token = T1, extra = {}) {
  const r = await fetch(`${base}/api/${caminho}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-stryx': '1', 'x-aparelho': token, ...extra }, body: JSON.stringify(corpo),
  })
  return { codigo: r.status, ...(await r.json()) }
}

before(async () => {
  sim = new Simulada({ perda: 0.05 })
  await sim.pronta
  usb = dgram.createSocket('udp4')
  usb.on('message', (m, de) => { clienteUsb = de; if (m.toString() !== 'oi') sim.usb(m.toString()) })
  await new Promise((ok) => usb.bind(0, '127.0.0.1', ok))
  som = new SomFalso(sim)
  pasta = mkdtempSync(join(tmpdir(), 'stryx-'))
  app = await iniciar({
    porta: 0, pasta, conferirMs: 120, calma: { porVez: 24, pausaMs: 0 }, som, click: clickFalso(doClick),
    tempos: { juntarMs: 150, trechoSeg: 0.3, assentarMs: 20, ruidoSeg: 4, show: { comecouMs: 60, tocouMs: 300, parouMs: 200, respiroMs: 100, juntoMs: 300 } }, alvos: [{ host: '127.0.0.1', porta: sim.porta }],
    comandoUsb: [process.execPath, fileURLToPath(new URL('./ponte-falsa.js', import.meta.url)), String(usb.address().port)],
  })
  base = `http://localhost:${app.porta}`
  await ate(() => app.mesa.pronta, 15000, 'leitura completa')
})
after(async () => { await app.fechar(); usb.close(); await sim.fechar(); rmSync(pasta, { recursive: true, force: true }) })

test('níveis em dB vão e voltam', () => {
  for (const [db, v] of [[10, 1], [0, 0.75], [-10, 0.5], [-30, 0.25], [-60, 0.0625], [-90, 0]]) {
    assert.ok(perto(p.paraNivel(db), v, 1e-9)); assert.ok(perto(p.paraDb(v), db, 1e-9))
  }
  assert.equal(p.textoUsb('/ch/04/mix/02/level', 0.75), '/ch/04/mix/02/level 0')
})
test('só grava o que está na lista', () => {
  for (const e of ['/headamp/01/gain', '/headamp/05/phantom', '/lr/mix/fader', '/ch/01/mix/07/level', '/ch/17/mix/01/level', '/ch/01/config/name', '/bus/7/mix/fader']) {
    assert.equal(p.podeGravar(e), false, e); assert.throws(() => app.mesa.gravar(e, 0.5))
  }
})
test('pacote quebrado não derruba', () => {
  for (const b of [Buffer.alloc(0), Buffer.from('lixo'), Buffer.from('/a'), Buffer.from('/meters/1\0\0\0,b\0\0')]) p.abrir(b)
})
test('subir é suave e descer é na hora', () => {
  assert.equal(proximoPasso(0.9, 0.1), 0.1)
  assert.ok(perto(p.paraDb(proximoPasso(0, 0.75)), -30, 1e-6))
  assert.ok(perto(p.paraDb(proximoPasso(0.5, 0.75)), -9.4, 1e-6))
})
test('procura a mesa em todos os endereços da rede, e só nela', () => {
  const r = alvosDaRede({ en0: [{ family: 'IPv4', address: '192.168.0.20', netmask: '255.255.255.0', internal: false }],
    lo0: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true }],
    vpn: [{ family: 'IPv4', address: '10.0.41.58', netmask: '255.0.0.0', internal: false }] }).map((a) => a.host)
  assert.equal(r.length, 254); assert.ok(r.includes('192.168.0.50') && r.includes('192.168.1.1') && !r.includes('192.168.0.20'))
})
test('ligar e ler não muda nada na mesa', () => {
  assert.equal(sim.escritas.length, 0)
  assert.equal(sim.recebidos.filter((m) => m.valores.length && m.endereco !== '/meters').length, 0, 'a rede só faz perguntas')
})
test('celular precisa ser liberado no Mac', async () => {
  assert.equal((await api('ajuste', { fonte: 'ch08', v: 0.5 })).codigo, 403)
  assert.equal((await api('pedir', { retorno: 3 })).codigo, 200)
  assert.equal((await api('ajuste', { fonte: 'ch08', v: 0.5 })).codigo, 403)
  assert.equal((await api('mac/liberar', { id: T1, sim: true })).codigo, 200)
  await api('pedir', { retorno: 5 }, T2); await api('mac/liberar', { id: T2, sim: true })
  assert.equal(sim.escritas.length, 0)
})
test('pedido de outro site é recusado, e a tela do Mac só abre no Mac', async () => {
  assert.equal((await api('ajuste', { fonte: 'ch08', v: 0.5 }, T1, { 'x-stryx': '' })).codigo, 403)
  const r = await fetch(`${base.replace('localhost', '127.0.0.1')}/mac`, { headers: {} })
  assert.notEqual(r.status, 403)
  assert.equal((await api('__proto__')).codigo, 404)
  assert.equal((await api('constructor')).codigo, 404)
})
test('ajusta só o próprio retorno, com subida suave até o limite', async () => {
  assert.equal(app.banda.teto(3), 1, 'de fábrica vai até +10 dB')
  await api('mac/configurar', { retorno: 3, teto: 0.75 })
  const antes = new Map(sim.estado); const n = sim.escritas.length
  assert.equal((await api('ajuste', { fonte: 'ch08', v: 1 })).codigo, 200)
  await ate(() => perto(sim.estado.get('/ch/08/mix/03/level'), 0.75), 6000, 'chegar no teto')
  const passos = sim.escritas.slice(n).map((e) => p.paraDb(e[1]))
  for (let i = 1; i < passos.length; i++) assert.ok(passos[i] - passos[i - 1] < 0.8, `degrau de ${passos[i] - passos[i - 1]} dB`)
  const mudou = [...sim.estado].filter(([e, v]) => antes.get(e) !== v).map(([e]) => e)
  assert.deepEqual(mudou, ['/ch/08/mix/03/level'])
})
test('valor estranho não passa', async () => {
  const n = sim.escritas.length
  for (const c of [{ fonte: 'ch08' }, { fonte: 'ch99', v: 0.1 }, { fonte: '/lr/mix/fader', v: 0.1 }, { fonte: 'ch08', v: 'x' }, { fonte: 'ch08', v: null }]) {
    assert.equal((await api('ajuste', c)).codigo, 409, JSON.stringify(c))
  }
  await espera(150); assert.equal(sim.escritas.length, n)
})
test('o limite nunca abaixa o que já estava mais alto', async () => {
  const e = '/ch/09/mix/03/level'
  app.mesa.comeco.set(e, 0.9)
  assert.equal(app.banda.limite(3, e), 0.9)
  app.mesa.comeco.set(e, 0.375)
})
test('mudança feita por fora aparece aqui', async () => {
  sim.estado.set('/ch/01/mix/03/level', 0.2)
  sim.s.send(p.montar('/ch/01/mix/03/level', 0.2), app.mesa.rede.address().port, '127.0.0.1')
  await ate(() => perto(app.mesa.valores.get('/ch/01/mix/03/level'), 0.2), 2000, 'ver a mudança')
  assert.equal(app.mesa.mudados.has('/ch/01/mix/03/level'), false)
})
test('ajuste que se perdeu no caminho é mandado de novo', async () => {
  const e = '/ch/11/mix/03/level', usb = sim.usb.bind(sim); let perdidos = 0
  sim.usb = (l) => { if (l.startsWith(e) && perdidos < 1) { perdidos++; return } usb(l) }
  await api('ajuste', { fonte: 'ch11', v: 0.1 })
  await ate(() => perto(sim.estado.get(e), 0.1), 3000, 'mandar de novo'); sim.usb = usb
  assert.equal(perdidos, 1); assert.ok(perto(app.mesa.valores.get(e), 0.1))
  await api('ajuste', { fonte: 'ch11', v: 0.375 }); await ate(() => perto(sim.estado.get(e), 0.375), 3000)
})
test('Falar tira do PA, abre nos retornos e devolve tudo igual', async () => {
  const antes = new Map(sim.estado)
  assert.equal((await api('falar', { ligado: true })).codigo, 200) // Ana, canal 13
  await ate(() => sim.estado.get('/ch/13/mix/fader') === 0 && perto(sim.estado.get('/ch/13/mix/06/level'), 0.5), 2000, 'abrir a fala')
  await api('falar', { ligado: false })
  await ate(() => [...antes].every(([e, v]) => perto(sim.estado.get(e), v)), 2000, 'devolver')
  assert.equal(existsSync(join(pasta, 'fala-em-aberto.json')), false)
})
test('Falar: vários ao mesmo tempo, cada um devolve só o seu', async () => {
  const antes = new Map(sim.estado), T4 = 'd'.repeat(32)
  await api('pedir', { retorno: 3 }, T4); await api('mac/liberar', { id: T4, sim: true })
  await api('falar', { ligado: true }) // Ana, canal 13
  assert.equal((await api('falar', { ligado: true }, T2)).codigo, 200) // Caio, canal 15
  assert.equal((await api('falar', { ligado: true }, T4)).codigo, 409, 'o mesmo microfone em dois celulares')
  await ate(() => sim.estado.get('/ch/13/mix/fader') === 0 && sim.estado.get('/ch/15/mix/fader') === 0, 1500)
  assert.ok(perto(sim.estado.get('/ch/15/mix/03/level'), 0.5) && perto(sim.estado.get('/ch/13/mix/05/level'), 0.5), 'um ouve o outro')
  assert.equal(JSON.parse(readFileSync(join(pasta, 'fala-em-aberto.json'), 'utf8')).salvo.length, 14)
  await api('falar', { ligado: false })
  await ate(() => perto(sim.estado.get('/ch/13/mix/fader'), antes.get('/ch/13/mix/fader')), 1500)
  assert.equal(sim.estado.get('/ch/15/mix/fader'), 0, 'o outro continua falando')
  for (let i = 0; i < 5; i++) { await api('falar', { ligado: true, seguir: true }, T2); await espera(500) }
  assert.equal(app.mesa.falas.size, 1); await api('mac/desligarFala', { id: T2 })
  await ate(() => [...antes].every(([e, v]) => perto(sim.estado.get(e), v)), 2000, 'devolver os dois')
  assert.equal(existsSync(join(pasta, 'fala-em-aberto.json')), false); await api('sair', {}, T4)
})
test('Falar com a mesa lenta: aplicou atrasado, e mesmo assim devolve tudo', async () => {
  const antes = new Map(sim.estado), naHora = sim.usb, atrasadas = [], avisos = []
  const anotar = (a) => avisos.push(a)
  app.mesa.on('aviso', anotar)
  sim.usb = (l) => atrasadas.push(l)
  await api('falar', { ligado: true })
  for (let i = 0; i < 20 && !avisos.length; i++) { await espera(300); await api('falar', { ligado: true, seguir: true }) }
  assert.ok(avisos.length, 'desistiu e avisou')
  sim.usb = naHora
  atrasadas.forEach((l) => sim.usb(l))
  assert.ok(perto(sim.estado.get('/ch/13/mix/05/level'), 0.5), 'aplicou depois')
  await api('falar', { ligado: false })
  await ate(() => [...antes].every(([e, v]) => perto(sim.estado.get(e), v)), 3000, 'devolver tudo')
  app.mesa.off('aviso', anotar)
})
test('ler a mesa toda não atrapalha quem está mexendo', async () => {
  const rapida = app.mesa.calma
  app.mesa.calma = { porVez: 3, pausaMs: 40 }
  await espera(700)
  let n = sim.recebidos.length
  app.mesa.ler()
  await espera(500)
  const lendo = sim.recebidos.length - n
  assert.ok(lendo > 6 && lendo < 50, `${lendo} perguntas em meio segundo`)
  const v = app.mesa.valores.get('/ch/01/mix/01/level')
  app.mesa.gravar('/ch/01/mix/01/level', v)
  await espera(80); n = sim.recebidos.length
  await espera(350)
  assert.ok(sim.recebidos.length - n < 12, `${sim.recebidos.length - n} perguntas enquanto alguém mexe`)
  app.mesa.calma = rapida
  await app.mesa.lendo
})
test('celular caiu falando: solta sozinho', async () => {
  const f = sim.estado.get('/ch/13/mix/fader')
  await api('falar', { ligado: true })
  await ate(() => sim.estado.get('/ch/13/mix/fader') === 0, 2000)
  const t = Date.now()
  await ate(() => perto(sim.estado.get('/ch/13/mix/fader'), f), 3500, 'soltar sozinho')
  assert.ok(Date.now() - t > 1200)
})
test('Falar ligado continua com o aviso do celular, e o Mac desliga sem ele religar', async () => {
  const f = sim.estado.get('/ch/13/mix/fader')
  assert.equal((await api('falar', { ligado: true, seguir: true })).codigo, 409, 'só um toque liga')
  await api('falar', { ligado: true })
  for (let i = 0; i < 6; i++) { await espera(500); assert.equal((await api('falar', { ligado: true, seguir: true })).codigo, 200) }
  assert.equal(sim.estado.get('/ch/13/mix/fader'), 0, 'passou de 2s e segue ligado')
  assert.equal((await api('mac/desligarFala')).codigo, 200)
  assert.equal((await api('falar', { ligado: true, seguir: true })).codigo, 409)
  await ate(() => perto(sim.estado.get('/ch/13/mix/fader'), f), 2000, 'voltar pro PA')
})
test('ajuste feito durante a fala vale quando solta', async () => {
  await api('falar', { ligado: true })
  await api('ajuste', { fonte: 'ch13', v: 0.3 })
  await espera(200)
  assert.ok(perto(sim.estado.get('/ch/13/mix/03/level'), 0.5), 'continua aberto enquanto fala')
  await api('falar', { ligado: false })
  await ate(() => perto(sim.estado.get('/ch/13/mix/03/level'), 0.3), 2000)
})
test('cabo USB solto no meio da fala: devolve quando volta', async () => {
  const f = sim.estado.get('/ch/13/mix/fader')
  await api('falar', { ligado: true })
  await ate(() => sim.estado.get('/ch/13/mix/fader') === 0, 2000)
  usb.send('desligada', clienteUsb.port, clienteUsb.address)
  await ate(() => !app.mesa.pronta, 1000)
  assert.equal((await api('ajuste', { fonte: 'ch08', v: 0.2 })).codigo, 409)
  await espera(2300); assert.equal(sim.estado.get('/ch/13/mix/fader'), 0)
  usb.send('ligada', clienteUsb.port, clienteUsb.address)
  await ate(() => perto(sim.estado.get('/ch/13/mix/fader'), f), 2000, 'devolver ao religar')
})
test('salvar e usar o retorno salvo', async () => {
  assert.equal((await api('salvar')).codigo, 200)
  const antes = sim.estado.get('/ch/10/mix/03/level')
  await api('ajuste', { fonte: 'ch10', v: 0.1 })
  await ate(() => perto(sim.estado.get('/ch/10/mix/03/level'), 0.1), 2000)
  assert.equal((await api('usar')).codigo, 200)
  await ate(() => perto(sim.estado.get('/ch/10/mix/03/level'), antes), 5000, 'voltar ao salvo')
})
test('voltar ao começo devolve só o que o programa mudou', async () => {
  await api('mac/comeco')
  await ate(() => [...app.mesa.mudados].every((e) => perto(sim.estado.get(e), app.mesa.comeco.get(e))), 6000, 'voltar ao começo')
  assert.ok(perto(sim.estado.get('/ch/01/mix/03/level'), 0.2), 'o que mudou por fora fica')
})
test('guarda cópia da mesa a cada leitura', async () => {
  const dir = join(pasta, 'leituras')
  await ate(() => readdirSync(dir).length > 0, 15000, 'cópia em arquivo')
  const c = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'))
  assert.ok(Object.keys(c.valores).length > 300)
})

const porFora = (e, v) => { sim.estado.set(e, v); sim.s.send(p.montar(e, v), app.mesa.rede.address().port, '127.0.0.1') }

// ── Passagem de som e caixas ────────────────────────────────────────
const parada = (x) => ate(() => !x.ocupada, 12000, 'terminar')
const iguais = (a, b, menos = []) => [...a].filter(([e, v]) => !perto(b.get(e), v, 0.004) && !menos.includes(e)).map(([e, v]) => [e, v, b.get(e)])

test('passagem: mede, propõe e não muda nada até aplicar', async () => {
  sim.estado.set('/ch/08/dyn/on', 0)
  const antes = new Map(sim.estado)
  som.nivel[8] = -25 // baixo chegando baixo
  assert.equal((await api('mac/gravarCanal', { canal: 8 })).codigo, 200)
  await parada(app.passagem)
  const v = app.passagem.visao()
  assert.equal(v.fase, 'proposta', v.erro)
  assert.deepEqual(v.itens.map((i) => i.id), ['ganho', 'corte', 'compressor'])
  assert.equal(v.itens[0].depois, '34 dB')
  assert.deepEqual(iguais(antes, sim.estado), [], 'mexeu antes da hora')
  assert.equal(som.tocados.every((t) => t.estado.get('/ch/08/mix/on') === 0), true, 'a medição do compressor é muda')
  assert.equal(existsSync(join(pasta, 'regulagem-em-aberto.json')), false)
})
test('passagem: ouvir antes e depois devolve o canal', async () => {
  const antes = new Map(sim.estado)
  for (const qual of ['antes', 'depois']) { await api('mac/ouvirCanal', { qual }); await parada(app.passagem); assert.equal(app.passagem.erro, null) }
  assert.deepEqual(iguais(antes, sim.estado), [])
  assert.equal(som.tocados.at(-1).estado.get('/ch/08/mix/on'), 1, 'agora é pra ouvir')
})
test('passagem: aplicar muda o ganho sem mudar o volume de ninguém', async () => {
  const antes = new Map(sim.estado)
  await api('mac/aplicarCanal', { quais: ['ganho', 'corte', 'compressor'] }); await parada(app.passagem)
  assert.equal(app.passagem.fase, 'pronta', app.passagem.erro)
  const g = real('/headamp/08/gain', sim.estado.get('/headamp/08/gain')) - 20
  assert.ok(perto(g, 14, 0.3))
  for (const e of ['/ch/08/mix/fader', '/ch/08/mix/01/level', '/ch/08/mix/06/level']) {
    assert.ok(perto(p.paraDb(sim.estado.get(e)) + g, p.paraDb(antes.get(e)), 0.3), e)
  }
  assert.ok(sim.estado.get('/ch/08/dyn/on') === 1 && sim.estado.get('/ch/08/preamp/hpon') === 1)
  const outros = [...sim.estado].filter(([e, v]) => antes.get(e) !== v && !/^\/(ch|headamp)\/08\//.test(e)).map(([e]) => e)
  assert.deepEqual(outros, [], 'outros canais ficam como estavam')
  await api('mac/desfazerCanal', { canal: 8 }); await parada(app.passagem)
  assert.deepEqual(iguais(antes, sim.estado), [], 'desfazer volta tudo')
})
test('passagem: avisa antes de aplicar quando um fader vai bater no máximo', async () => {
  const e = '/ch/08/mix/05/level', antes = sim.estado.get(e), nivel = som.nivel[8]
  porFora(e, 0.95); som.nivel[8] = 3 // +8 dB no retorno do Caio, e o som chegando forte demais
  await espera(100); await api('mac/gravarCanal', { canal: 8 }); await parada(app.passagem)
  const v = app.passagem.visao()
  assert.match(v.avisos.join(), /batem no máximo.*no retorno de Caio \(-\d/, v.erro); assert.deepEqual(v.bom, [-14, -8])
  som.nivel[8] = nivel; porFora(e, antes); app.passagem.zerar(); await espera(300)
})
test('passagem: canal sem som avisa e não muda nada', async () => {
  const antes = new Map(sim.estado); som.nivel[2] = null
  await api('mac/gravarCanal', { canal: 2 }); await parada(app.passagem)
  assert.match(app.passagem.erro, /Não chegou som/); assert.deepEqual(iguais(antes, sim.estado), [])
})
test('caixas: cala o microfone da sala, acha a sobra e devolve tudo', async () => {
  const antes = new Map(sim.estado)
  await api('mac/medirCaixas', { mic: 6 }); await parada(app.caixas)
  assert.match(app.caixas.aviso || '', /Aumente um pouco/, 'começa baixo demais pra medir')
  for (let i = 0; i < 6; i++) await api('mac/volumeDoRuido', { passo: 1 })
  await api('mac/medirCaixas', { mic: 6 }); await parada(app.caixas)
  const t = som.tocados.at(-1)
  assert.equal(t.mic, 6); assert.equal(t.estado.get('/ch/06/mix/fader'), 0); assert.equal(t.estado.get('/ch/06/mix/03/level'), 0)
  assert.ok(app.caixas.cortes.some((c) => c.f >= 200 && c.f <= 315), JSON.stringify(app.caixas.visao()))
  assert.deepEqual(iguais(antes, sim.estado), [])
})
test('caixas: aplica só cortes no PA e desfaz', async () => {
  const antes = new Map(sim.estado)
  await api('mac/aplicarCortes'); await parada(app.caixas)
  assert.equal(app.caixas.erro, null); assert.equal(sim.estado.get('/lr/eq/on'), 1)
  const gs = [1, 2, 3, 4, 5, 6].map((b) => real(`/lr/eq/${b}/g`, sim.estado.get(`/lr/eq/${b}/g`)))
  assert.ok(gs.every((g) => g <= 0.1 && g >= -6.1) && gs.some((g) => g < -2), gs.join())
  await api('mac/desfazerCaixas'); await parada(app.caixas)
  assert.deepEqual(iguais(antes, sim.estado), [])
})
test('microfonia: acha o apito e corta só no retorno escolhido', async () => {
  const antes = new Map(sim.estado); som.apito = 2500; som.nivel[13] = -15
  await api('mac/procurarApito', { canal: 13 }); await parada(app.caixas); som.apito = null
  assert.ok(Math.abs(app.caixas.apito.f - 2500) < 15)
  await api('mac/cortarApito', { saida: 3 }); await parada(app.caixas)
  const mudou = [...sim.estado].filter(([e, v]) => antes.get(e) !== v).map(([e]) => e)
  assert.ok(mudou.length > 0 && mudou.every((e) => e.startsWith('/bus/3/eq/')), mudou.join())
})
test('canais em par: um fader só, sem rajada, e os dois lados juntos', async () => {
  const antes = new Map(sim.estado); sim.rajadas = 0
  const nomes = app.banda.fontes(3).map((f) => f.nome)
  assert.ok(nomes.includes('Over') && !nomes.includes('Over R'), nomes.join())
  await api('ajuste', { fonte: 'ch05', v: 0.2 })
  await ate(() => perto(sim.estado.get('/ch/05/mix/03/level'), 0.2) && perto(sim.estado.get('/ch/06/mix/03/level'), 0.2), 2000, 'os dois lados')
  await api('comeco'); await ate(() => iguais(antes, sim.estado).length === 0, 4000, 'voltar')
  await api('mac/gravarCanal', { canal: 5 }); await parada(app.passagem); assert.equal(app.passagem.erro, null)
  await api('mac/aplicarCanal', { quais: app.passagem.visao().itens.map((i) => i.id) }); await parada(app.passagem)
  assert.equal(app.passagem.fase, 'pronta', app.passagem.erro)
  assert.ok(perto(sim.estado.get('/ch/06/preamp/hpf'), sim.estado.get('/ch/05/preamp/hpf')))
  await api('mac/desfazerCanal', { canal: 5 }); await parada(app.passagem)
  assert.deepEqual(iguais(antes, sim.estado), []); assert.equal(sim.rajadas, 0)
})
test('celular não alcança a parte técnica', async () => {
  for (const a of ['gravarCanal', 'aplicarCanal', 'aplicarCortes', 'medirCaixas']) assert.equal((await api(a, { canal: 1 })).codigo, 404)
})

// ── Show e click ────────────────────────────────────────────────────
const SHOW = { evento: { id: 'e1', nome: 'Ensaio' }, musicas: [{ id: 'a', titulo: 'Um', bpm: 120, notas: 'Final seco' }, { id: 'b', titulo: 'Dois', bpm: '95' }, { id: 'c', titulo: 'Três' }, { titulo: '' }, null] }
const tocarPor = async (ms, niveis) => { for (const f = Date.now() + ms; Date.now() < f;) { sim.canaisEm(niveis); await espera(20) } }

test('show: só o The Stryx, de dentro do Mac, manda as músicas', async () => {
  const mandar = (origin, extra = {}) => fetch(`${base}/api/mac/receberShow`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-stryx': '1', origin, ...extra }, body: JSON.stringify(SHOW) })
  const p1 = await fetch(`${base}/api/mac/receberShow`, { method: 'OPTIONS', headers: { origin: 'https://matheusdacio.github.io' } })
  assert.equal(p1.status, 204); assert.equal(p1.headers.get('access-control-allow-origin'), 'https://matheusdacio.github.io')
  assert.equal((await mandar('https://outro.site')).headers.get('access-control-allow-origin'), null)
  const r = await (await mandar('https://matheusdacio.github.io')).json()
  assert.equal(r.musicas, 3); assert.match(r.endereco, /^http:\/\/[^/]+\.local:\d+$/)
  const l = await (await fetch(`${base}/api/show`)).json()
  assert.deepEqual(l.musicas.map((m) => [m.titulo, m.bpm]), [['Um', 120], ['Dois', 95], ['Três', null]])
  assert.equal((await api('mac/receberShow', { musicas: [] })).codigo, 409, 'evento vazio não apaga o que tem')
  assert.equal(app.show.dados.musicas.length, 3)
})
test('show: qualquer um troca pra todos, e dois toques juntos valem um', async () => {
  assert.equal((await api('trocarMusica', { indice: 1 })).trocou, true)
  const junto = await api('trocarMusica', { indice: 1 }, T2); assert.equal(junto.codigo, 200); assert.equal(junto.trocou, false)
  assert.equal((await api('trocarMusica', { indice: 2 }, T2)).trocou, false, 'a tela dele mudou debaixo do dedo')
  assert.equal(app.show.dados.atual, 1)
  await espera(350)
  assert.equal((await api('trocarMusica', { indice: 2 }, T2)).trocou, true); assert.equal(app.show.dados.atual, 2)
  assert.equal((await api('trocarMusica', { indice: 1 }, T2)).trocou, true, 'a mesma pessoa pode voltar na hora')
  assert.equal((await api('trocarMusica', { indice: 0 }, 'c'.repeat(32))).codigo, 403, 'precisa estar liberado')
  assert.equal((await api('trocarMusica', { indice: 0 }, T2)).trocou, true)
  for (const indice of [-1, 9, 1.5, 'x', null]) assert.equal((await api('trocarMusica', { indice }, T2)).codigo, 409)
  assert.equal(JSON.parse(readFileSync(join(pasta, 'show.json'), 'utf8')).atual, 0, 'reabrir volta pra onde parou')
})
test('show: o Mac escolhe quem troca, um ou vários', async () => {
  const espiar = () => app.banda.podeTrocar(T1)
  assert.ok(espiar() && app.banda.podeTrocar(T2), 'de início, todos')
  assert.equal((await api('mac/configurar', { retorno: 3, troca: false })).codigo, 200)
  await espera(350); assert.equal((await api('trocarMusica', { indice: 1 })).codigo, 409); assert.equal(app.show.dados.atual, 0)
  assert.equal((await api('trocarMusica', { indice: 1 }, T2)).trocou, true, 'os outros continuam trocando')
  await espera(350); assert.equal((await api('mac/trocarMusica', { indice: 0 })).trocou, true, 'o Mac sempre troca')
  await api('mac/configurar', { retorno: 3, teto: 0.75 }); assert.equal(espiar(), false, 'mexer no limite não devolve a permissão')
  await api('mac/configurar', { retorno: 3, troca: true }); await espera(350); assert.equal((await api('trocarMusica', { indice: 1 })).trocou, true)
  await api('trocarMusica', { indice: 0 }); await espera(350)
})
test('show: silêncio só avisa; parada curta não, e a música nunca troca sozinha', async () => {
  await ate(() => sim.quemOuve, 6000, 'assinar o medidor')
  app.show.esquecer(); app.show.anterior = null
  await tocarPor(500, { 8: -15 }); await tocarPor(120, {}); assert.equal(app.show.sugestao, false, 'parada curta')
  await tocarPor(150, { 8: -15 }); await tocarPor(400, { 13: -10 }); assert.equal(app.show.sugestao, true, 'voz falando não conta como música')
  assert.equal(app.show.dados.atual, 0)
  await tocarPor(200, { 8: -15 }); assert.equal(app.show.sugestao, false, 'a banda voltou')
  await tocarPor(200, { 8: -15 }); await api('trocarMusica', { indice: 1 }, T2)
  assert.equal(app.show.terminandoAnterior, true); await tocarPor(250, {}); assert.equal(app.show.terminandoAnterior, false)
})
test('click: precisa preparar, e prepara com o PA fechado antes de tudo', async () => {
  assert.equal((await api('click', { ligado: true })).codigo, 409)
  const antes = new Map(sim.estado), n = sim.escritas.length
  sim.estado.set('/ch/02/mix/09/level', 0.3); assert.equal((await api('mac/prepararClick')).codigo, 409, 'efeito em uso')
  sim.estado.set('/ch/02/mix/09/level', 0); assert.equal(sim.escritas.length, n)
  assert.equal((await api('mac/prepararClick')).codigo, 200)
  const ordem = sim.escritas.slice(n).map(([e]) => e)
  assert.ok(ordem.indexOf('/rtn/3/mix/lr') < ordem.indexOf('/rtn/3/preamp/rtnsw')); assert.equal(sim.estado.get('/rtn/3/mix/lr'), 0)
  assert.ok([...sim.estado].filter(([e, v]) => antes.get(e) !== v).every(([e]) => e.startsWith('/rtn/3/')))
})
test('click: abre só no retorno de quem ligou, no tempo da música', async () => {
  doClick.length = 0
  await api('trocarMusica', { indice: 0 }, T2)
  assert.equal((await api('click', { ligado: true })).codigo, 200)
  assert.deepEqual(doClick.slice(-1), ['comecar 120'])
  await ate(() => perto(sim.estado.get('/rtn/3/mix/03/level'), 0.5), 3000)
  for (const r of [1, 2, 4, 5, 6]) assert.equal(sim.estado.get(`/rtn/3/mix/0${r}/level`), 0)
  const n = doClick.length
  await api('click', { ligado: true }, T2); assert.equal(doClick.length, n, 'quem entra depois não recomeça o click')
  await api('click', { ligado: false }, T2); assert.ok(app.click.tocando)
  await ate(() => sim.estado.get('/rtn/3/mix/05/level') === 0, 2000)
  await api('clickDoUm'); assert.equal(doClick.at(-1), 'comecar 120'); assert.equal((await api('clickDoUm', {}, T2)).codigo, 409)
})
test('click: trocar de música para, e não começa sozinho', async () => {
  await api('trocarMusica', { indice: 1 }, T2)
  assert.equal(doClick.at(-1), 'parar'); assert.equal(app.click.tocando, null); assert.equal(app.click.bpm, 95); assert.ok(app.click.ligados.has(T1))
  await api('clickDoUm'); assert.equal(doClick.at(-1), 'comecar 95')
  await api('trocarMusica', { indice: 2 }, T2); assert.equal((await api('clickDoUm')).codigo, 409, 'sem BPM')
  await api('trocarMusica', { indice: 0 }, T2); await api('clickDoUm')
})
test('click: abriu no PA por fora, para na hora', async () => {
  sim.estado.set('/rtn/3/mix/lr', 1); sim.s.send(p.montar('/rtn/3/mix/lr', 1, 'i'), app.mesa.rede.address().port, '127.0.0.1')
  await ate(() => !app.click.tocando, 2000, 'parar'); assert.equal(doClick.at(-1), 'parar')
  sim.estado.set('/rtn/3/mix/lr', 0); sim.s.send(p.montar('/rtn/3/mix/lr', 0, 'i'), app.mesa.rede.address().port, '127.0.0.1')
  await ate(() => app.click.preparado, 2000)
})
test('click: desmontar devolve o efeito 3 como era', async () => {
  await api('click', { ligado: false })
  assert.equal((await api('mac/desmontarClick')).codigo, 200)
  for (const [e, v] of Object.entries({ 'config/name': '', 'mix/lr': 1, 'preamp/rtnsw': 0, 'config/rtnsrc': 2, 'mix/03/level': 0 })) assert.equal(sim.estado.get(`/rtn/3/${e}`), v, e)
})
