// Histórico, avisos de mudança por fora e cópias da mesa. Arquivo próprio pra
// rodar ao lado dos outros testes
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as p from '../protocolo.js'
import { iniciar } from '../servidor.js'
import { Usb } from '../usb.js'
import { Simulada, SomFalso, clickFalso } from './simulada.js'

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms))
async function ate(cond, ms = 3000, oque = 'condição') {
  for (const fim = Date.now() + ms; Date.now() < fim; await espera(15)) if (cond()) return
  assert.fail(`não aconteceu: ${oque}`)
}
const perto = (a, b, t = 0.002) => a === b || Math.abs(a - b) <= t
const iguais = (a, b) => [...a].filter(([e, v]) => !perto(b.get(e), v, 0.004)).map(([e, v]) => [e, v, b.get(e)])
const parada = (x) => ate(() => !x.ocupada, 12000, 'terminar')

let sim, som, app, pasta, usb, base
let outro = false // o M-AIR Edit está aberto?
const T1 = 'a'.repeat(32)
async function api(caminho, corpo = {}) {
  const r = await fetch(`${base}/api/${caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-stryx': '1', 'x-aparelho': T1 }, body: JSON.stringify(corpo) })
  return { codigo: r.status, ...(await r.json()) }
}

before(async () => {
  sim = new Simulada({ perda: 0.02 })
  await sim.pronta
  usb = dgram.createSocket('udp4')
  usb.on('message', (m) => { if (m.toString() !== 'oi') sim.usb(m.toString()) })
  await new Promise((ok) => usb.bind(0, '127.0.0.1', ok))
  pasta = mkdtempSync(join(tmpdir(), 'stryx-cuidados-'))
  som = new SomFalso(sim)
  app = await iniciar({
    porta: 0, pasta, conferirMs: 120, calma: { porVez: 24, pausaMs: 0 }, som, click: clickFalso([]), outroAberto: async () => outro,
    tempos: { juntarMs: 150, olharMs: 60 }, alvos: [{ host: '127.0.0.1', porta: sim.porta }],
    comandoUsb: [process.execPath, fileURLToPath(new URL('./ponte-falsa.js', import.meta.url)), String(usb.address().port)],
  })
  base = `http://localhost:${app.porta}`
  await ate(() => app.mesa.pronta, 15000, 'leitura completa')
  await api('pedir', { retorno: 3 })
  await api('mac/liberar', { id: T1, sim: true })
})
after(async () => { await app.fechar(); usb.close(); await sim.fechar(); rmSync(pasta, { recursive: true, force: true }) })

const porFora = (e, v) => { sim.estado.set(e, v); sim.s.send(p.montar(e, v), app.mesa.rede.address().port, '127.0.0.1') }
const anotado = () => app.historico.linhas.map((l) => `${l.quem}: ${l.oque}`)

test('histórico: arrastar o fader vira uma linha, com quem e quanto', async () => {
  const antes = app.mesa.valores.get('/ch/12/mix/03/level'), n = app.historico.linhas.length
  for (const v of [0.3, 0.25, 0.2, 0.125]) await api('ajuste', { fonte: 'ch12', v })
  await ate(() => app.historico.linhas.length > n, 2000, 'anotar')
  assert.deepEqual(anotado().slice(n), ['Ana: Teclado no retorno de Ana: -20 dB → -50 dB'])
  await api('ajuste', { fonte: 'ch12', v: antes })
  await ate(() => perto(sim.estado.get('/ch/12/mix/03/level'), antes) && app.historico.linhas.length > n + 1, 6000)
  assert.equal(readFileSync(join(pasta, 'historico.jsonl'), 'utf8').trim().split('\n').length, app.historico.linhas.length)
})
test('ganho mudou por fora: avisa, anota e devolve', async () => {
  const e = '/headamp/08/gain', antes = sim.estado.get(e), n = app.historico.linhas.length
  for (const db of [24, 30, 38.5]) { porFora(e, (db + 12) / 72); await espera(30) }
  await ate(() => app.vigia.visao().ganhos.length === 1 && app.historico.linhas.length > n, 2000, 'avisar')
  assert.deepEqual(app.vigia.visao().ganhos[0], { canal: 8, nome: 'Baixo', de: '20', para: '38,5', dif: '18,5', subiu: true })
  assert.deepEqual(anotado().slice(n), ['Por fora: Baixo, ganho: 20 dB → 38,5 dB'])
  assert.equal((await api('mac/devolverGanhos', { canais: [8] })).codigo, 200)
  await ate(() => perto(sim.estado.get(e), antes) && !app.vigia.visao().ganhos.length, 3000, 'devolver o ganho')
  await espera(500) // logo depois de gravar, o eco da própria mesa não conta
  porFora(e, 0.6); await ate(() => app.vigia.visao().ganhos.length === 1, 2000); porFora(e, antes)
  await ate(() => !app.vigia.visao().ganhos.length, 2000, 'voltou sozinho: o aviso some')
})
test('ganho mudou por fora: compensa nos volumes e fica com o ganho novo', async () => {
  const E = (x) => `/ch/08/${x}`, g = '/headamp/08/gain', nivel = (e) => p.paraDb(sim.estado.get(e))
  await espera(500); porFora(E('dyn/on'), 1); porFora(E('dyn/thr'), 0.5); porFora(E('mix/06/level'), 0); await espera(100)
  const volumes = [E('mix/fader'), ...[1, 2, 3, 4, 5, 7, 10].map((n) => E(`mix/${String(n).padStart(2, '0')}/level`))], antes = new Map(sim.estado), db = volumes.map(nivel)
  porFora(g, (26 + 12) / 72); await ate(() => app.vigia.visao().ganhos.length === 1, 2000)
  const r = await api('mac/compensarGanhos', { canais: [8] }); assert.equal(r.codigo, 200, r.erro)
  await ate(() => !app.vigia.visao().ganhos.length, 5000, 'compensar')
  volumes.forEach((e, i) => assert.ok(Math.abs(nivel(e) - (db[i] - 6)) < 0.2, `${e}: ${db[i]} → ${nivel(e)}`))
  assert.equal(sim.estado.get(E('mix/06/level')), 0, 'fechado continua fechado')
  assert.ok(perto(sim.estado.get(E('dyn/thr')), 0.6), 'o compressor acompanha'); assert.ok(perto(sim.estado.get(g), 38 / 72))
  assert.match(anotado().at(-1), /^Mac: Baixo: ganho mantido em 26 dB, com os volumes abaixados em 6 dB$/)
  await espera(500); for (const e of [g, ...volumes, E('dyn/on'), E('dyn/thr'), E('mix/06/level')]) porFora(e, e === E('mix/06/level') ? 0.375 : antes.get(e))
  await espera(400); await api('mac/aceitarGanhos', { canais: [8] })
})
test('ganho de canal em par mudou e voltou por fora: nenhum aviso falso', async () => {
  const antes = sim.estado.get('/headamp/05/gain'), par = (v) => { porFora('/headamp/05/gain', v); porFora('/headamp/06/gain', v) }
  par(antes + 4 / 72); await ate(() => app.vigia.visao().ganhos.length === 1, 2000)
  assert.equal(app.vigia.visao().ganhos[0].dif, '4')
  par(antes); await espera(300); assert.deepEqual(app.vigia.visao().ganhos, [])
})
test('cena carregada por fora vira uma linha só', async () => {
  const mexidos = Array.from({ length: 16 }, (_, i) => `/ch/${String(i + 1).padStart(2, '0')}/mix/02/level`), antes = mexidos.map((e) => sim.estado.get(e)), n = app.historico.linhas.length
  mexidos.forEach((e) => porFora(e, 0.7))
  await ate(() => app.historico.linhas.length > n, 2000)
  assert.match(anotado().at(-1), /^Por fora: 1\d ajustes mudaram de uma vez$/)
  mexidos.forEach((e, i) => porFora(e, antes[i])); await espera(400)
})
test('anota quando o M-AIR Edit abre e fecha', async () => {
  outro = true; await ate(() => app.vigia.aberto, 1000)
  outro = false; await ate(() => !app.vigia.aberto, 1000)
  assert.deepEqual(anotado().slice(-2), ['M-AIR Edit: abriu neste Mac', 'M-AIR Edit: fechou'])
})
test('cópia: compara, devolve só o grupo marcado e desfaz', async () => {
  await ate(() => !app.mesa.copiando, 15000)
  assert.equal((await api('mac/guardarCopia')).codigo, 200)
  await ate(() => app.copias.versao > 0 && !app.mesa.copiando, 15000, 'guardar')
  const [{ nome }] = (await api('mac/copias')).lista, boa = new Map(sim.estado)
  const muda = { '/headamp/08/gain': 0.7, '/ch/08/mix/fader': 1, '/ch/08/mix/05/level': 0.95, '/ch/09/mix/05/level': 0.1, '/ch/08/dyn/thr': 0.2, '/ch/05/mix/05/level': 0.8, '/ch/06/mix/05/level': 0.8,
    '/lr/mix/fader': 0.3, '/headamp/05/phantom': 1, '/rtn/3/mix/lr': 0, '/rtn/3/mix/05/level': 0.6 } // o de baixo não é da conta dela
  for (const [e, v] of Object.entries(muda)) porFora(e, v)
  await espera(500)
  const mexida = new Map(sim.estado), escritas = sim.escritas.length
  await api('mac/compararCopia', { nome }); await parada(app.copias)
  const v = app.copias.visao()
  assert.equal(v.fase, 'comparada', v.erro); assert.equal(sim.escritas.length, escritas, 'comparar não muda nada')
  assert.deepEqual(v.grupos.map((g) => [g.id, g.itens.length]), [['som', 2], ['pa', 1], ['r5', 3]])
  assert.ok(v.grupos[2].itens.includes('Baixo no retorno de Caio: +8 dB → -20 dB'), v.grupos[2].itens.join())
  await api('mac/devolverCopia', { grupos: ['som', 'r5'] }); await parada(app.copias)
  assert.equal(app.copias.erro, null)
  for (const e of ['/headamp/08/gain', '/ch/08/mix/05/level', '/ch/09/mix/05/level', '/ch/08/dyn/thr', '/ch/05/mix/05/level', '/ch/06/mix/05/level']) assert.ok(perto(sim.estado.get(e), boa.get(e), 0.004), e)
  for (const e of ['/ch/08/mix/fader', '/lr/mix/fader', '/headamp/05/phantom', '/rtn/3/mix/lr', '/rtn/3/mix/05/level']) assert.equal(sim.estado.get(e), muda[e], `não era pra mexer em ${e}`)
  assert.equal(app.vigia.visao().ganhos.length, 0)
  await api('mac/desfazerCopia'); await parada(app.copias)
  assert.deepEqual(iguais(mexida, sim.estado), [])
  for (const e of Object.keys(muda)) porFora(e, boa.get(e))
  await espera(500)
})
test('cópia de outra montagem de canais é recusada', async () => {
  const [{ nome }] = app.copias.lista(), dir = join(pasta, 'leituras'), c = JSON.parse(readFileSync(join(dir, nome), 'utf8'))
  c.valores['/ch/01/config/name'] = 'Vocal'
  writeFileSync(join(dir, 'mesa-2020-01-01-100000.json'), JSON.stringify(c))
  const r = await api('mac/compararCopia', { nome: 'mesa-2020-01-01-100000.json' })
  assert.equal(r.codigo, 409); assert.match(r.erro, /era "Vocal"/)
  for (const nome of ['../banda.json', 'x', null]) assert.equal((await api('mac/compararCopia', { nome })).codigo, 409)
  rmSync(join(dir, 'mesa-2020-01-01-100000.json'))
})
test('USB: a ponte saiu sem achar a mesa, abre outra e liga', async () => {
  const marca = join(pasta, 'ja-abriu')
  const u = new Usb([process.execPath, '-e', `const fs = require('fs'); if (fs.existsSync(${JSON.stringify(marca)})) { console.log('ligada'); process.stdin.resume().on('end', () => process.exit(0)) } else { fs.writeFileSync(${JSON.stringify(marca)}, ''); console.log('desligada'); process.exit(0) }`])
  await ate(() => u.ligada, 4000, 'ligar na segunda')
  await u.fechar()
  assert.equal(u.ligada, false)
})

// ── Gravação da banda ───────────────────────────────────────────────
const LIGA = Array.from({ length: 16 }, (_, i) => `/ch/${String(i + 1).padStart(2, '0')}/preamp/rtnsw`)
const DO_PLAYLIST = ['/rtn/4/mix/fader', ...[1, 2, 3, 4, 5, 6].map((r) => `/rtn/4/mix/0${r}/level`)]
const ligados = (v) => LIGA.every((e) => sim.estado.get(e) === v)

test('gravação: grava sem mexer na mesa, e diz quem estourou e quem ficou sem som', async () => {
  const antes = new Map(sim.estado), escritas = sim.escritas.length
  assert.equal((await api('mac/gravarBanda')).codigo, 200)
  await ate(() => app.fita.t >= 3, 3000, 'gravar')
  assert.equal((await api('mac/gravarCanal', { canal: 8 })).codigo, 409, 'uma coisa de cada vez')
  await api('mac/pararGravacao'); await ate(() => app.fita.fase === 'parada', 2000)
  const v = app.fita.visao()
  assert.equal(v.erro, null); assert.equal(v.lista.length, 1); assert.deepEqual(v.resumo.estourou, ['Ana']); assert.deepEqual(v.resumo.semSom, ['Violao'])
  assert.deepEqual(iguais(antes, sim.estado), []); assert.equal(sim.escritas.length, escritas)
})
test('gravação: entra no lugar dos microfones, com o Playlist fechado, e devolve tudo', async () => {
  const antes = new Map(sim.estado), [{ id }] = app.fita.visao().lista
  porFora('/headamp/08/gain', antes.get('/headamp/08/gain') + 6 / 72); await ate(() => app.vigia.visao().ganhos.length === 1, 2000)
  await api('mac/aceitarGanhos', { canais: [8] })
  assert.equal((await api('mac/tocarBanda', { id })).codigo, 200)
  await ate(() => app.fita.fase === 'tocando', 4000, 'começar')
  assert.ok(ligados(1), 'todos os canais na gravação'); for (const e of DO_PLAYLIST) assert.equal(sim.estado.get(e), 0, e)
  // Trim da entrada USB descontado, e o ganho que subiu 6 dB aparece no som
  const db = (x) => 20 * Math.log10(x), trim = antes.get('/ch/01/preamp/rtntrim') * 36 - 18
  assert.ok(Math.abs(db(som.fita.volumes[0]) + trim) < 0.1); assert.ok(Math.abs(db(som.fita.volumes[7]) + trim - 6) < 0.1, String(db(som.fita.volumes[7])))
  assert.equal((await api('falar', { ligado: true })).codigo, 409, 'sem microfone não tem Falar')
  assert.equal((await api('ajuste', { fonte: 'playlist', v: 0.5 })).codigo, 409)
  assert.equal((await api('ajuste', { fonte: 'ch12', v: 0.2 })).codigo, 200, 'o retorno se ajusta normalmente')
  await api('mac/comeco'); await espera(200); assert.ok(ligados(1), 'voltar ao começo não liga os microfones')
  await api('mac/pausarBanda'); assert.equal(app.fita.fase, 'pausada'); const t = app.fita.t; await espera(80); assert.equal(app.fita.t, t); assert.ok(ligados(1))
  await api('mac/pausarBanda'); await ate(() => app.fita.fase === 'tocando' && app.fita.t > t, 1000, 'continuar'); assert.equal(som.fita.de, t)
  await api('mac/pularBanda', { seg: 1 }); assert.deepEqual(som.fita.pulos, ['ir 1'])
  assert.equal((await api('mac/apagarGravacao', { id })).codigo, 409)
  await api('mac/voltarMicrofones'); await ate(() => app.fita.fase === 'parada', 4000, 'voltar')
  assert.ok(ligados(0), 'microfones de volta'); for (const e of DO_PLAYLIST) assert.ok(perto(sim.estado.get(e), antes.get(e)), e)
  assert.equal(app.fita.erro, null); assert.equal(app.mesa.emAberto, false)
  await espera(500); porFora('/headamp/08/gain', antes.get('/headamp/08/gain')); await espera(200)
})
test('gravação: o som caiu no meio, os microfones voltam sozinhos', async () => {
  const [{ id }] = app.fita.visao().lista
  await api('mac/tocarBanda', { id }); await ate(() => app.fita.fase === 'tocando', 4000)
  som.cair('O som falhou.'); await ate(() => app.fita.fase === 'parada', 4000)
  assert.ok(ligados(0)); assert.equal(app.fita.erro, 'O som falhou.')
})
test('gravação: de outra ordem de canais não toca, e apagar some com o arquivo', async () => {
  const [{ id }] = app.fita.visao().lista, wav = join(pasta, 'gravacoes', `${id}.wav`)
  porFora('/ch/02/config/name', 'x'); app.mesa.valores.set('/ch/02/config/name', 'Pandeiro')
  const r = await api('mac/tocarBanda', { id }); assert.equal(r.codigo, 409); assert.match(r.erro, /o 2 era "Caixa" e agora é "Pandeiro"/)
  sim.estado.set('/ch/02/config/name', 'Caixa'); app.mesa.valores.set('/ch/02/config/name', 'Caixa')
  for (const ruim of ['../banda', 'banda-x', '']) assert.equal((await api('mac/apagarGravacao', { id: ruim })).codigo, 409)
  assert.ok(existsSync(wav)); await api('mac/apagarGravacao', { id }); assert.equal(existsSync(wav), false); assert.equal(app.fita.visao().lista.length, 0)
})
test('resposta atrasada da mesa durante um ajuste não vira mudança "por fora"', async () => {
  const e = '/ch/09/dyn/thr', n = app.historico.linhas.length, naHora = sim.usb, avisos = []; const anotar = (m) => avisos.push(m)
  await app.mesa.conhecer([e]); app.mesa.on('porFora', anotar)
  sim.usb = (l) => setTimeout(() => naHora.call(sim, l), 600) // a mesa ocupada demora
  assert.deepEqual(await app.mesa.aplicar([[e, 0.3]]), []); sim.usb = naHora
  await espera(900); app.mesa.off('porFora', anotar)
  assert.deepEqual(avisos, []); assert.equal(app.historico.linhas.length, n)
})
