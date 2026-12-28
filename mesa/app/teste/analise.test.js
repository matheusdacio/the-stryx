import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as a from '../analise.js'
import * as r from '../regulagem.js'

const tom = (f, seg, amp) => Float32Array.from({ length: seg * a.TAXA }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / a.TAXA))
const somar = (...s) => Float32Array.from(s[0], (_, i) => s.reduce((t, x) => t + (x[i] || 0), 0))
function sino(som, f, db, q) { // filtro de sino, pra imitar uma sala que sobra numa faixa
  const A = 10 ** (db / 40), w = (2 * Math.PI * f) / a.TAXA, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al / A
  const b = [(1 + al * A) / a0, (-2 * c) / a0, (1 - al * A) / a0], d = [(-2 * c) / a0, (1 - al / A) / a0]
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  return som.map((x) => { const y = b[0] * x + b[1] * x1 + b[2] * x2 - d[0] * y1 - d[1] * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y })
}

test('conversões técnicas vão e voltam', () => {
  for (const [e, x] of [['/headamp/08/gain', 20], ['/ch/08/preamp/hpf', 100], ['/ch/08/dyn/thr', -22], ['/ch/08/dyn/ratio', 3], ['/ch/08/dyn/release', 120], ['/lr/eq/2/q', 2], ['/lr/eq/2/f', 250], ['/bus/3/eq/1/g', -4]]) {
    assert.ok(Math.abs(r.real(e, r.bruto(e, x)) - x) < 1e-6, e)
  }
  assert.equal(r.textoDe('/ch/08/dyn/ratio', 5), '/ch/08/dyn/ratio 3.0')
  assert.equal(r.textoDe('/ch/08/preamp/hpon', 1), '/ch/08/preamp/hpon ON')
})
test('phantom, Main e roteamento não se mexem', () => {
  for (const e of ['/headamp/05/phantom', '/lr/mix/fader', '/lr/mix/on', '/ch/01/config/insrc', '/routing/main/01/src', '/ch/01/mix/lr']) {
    assert.equal(r.podeRegular(e), false, e); assert.throws(() => r.textoDe(e, 1))
  }
})
test('reconhece o instrumento pelo nome do canal', () => {
  const t = Object.fromEntries(['Bumbo', 'Caixa', 'Tom 1', 'Over L', 'Surdo', 'Baixo', 'Violao', 'Gtr Base', 'Gtr Solo', 'Teclado', 'Cristiano', 'Marcos'].map((n) => [n, a.tipoPeloNome(n)]))
  assert.deepEqual(Object.values(t), ['bumbo', 'caixa', 'tom', 'over', 'surdo', 'baixo', 'violao', 'guitarra', 'guitarra', 'teclado', 'voz', 'voz'])
})
test('ganho: mantém o bom, sobe o baixo, desce o que estoura', () => {
  assert.equal(a.ganhoCerto(20, a.medir(tom(100, 3, 0.28))).ganho, 20)
  assert.equal(a.ganhoCerto(20, a.medir(tom(100, 3, 0.05))).ganho, 35)
  const e = a.ganhoCerto(40, a.medir(tom(100, 3, 1.2).map((x) => Math.max(-1, Math.min(1, x)))))
  assert.equal(e.ganho, 28); assert.equal(e.repetir, true)
})
test('um esbarrão não decide o ganho', () => {
  const s = tom(100, 10, 0.28); s[50000] = 0.9
  assert.equal(a.ganhoCerto(20, a.medir(s)).ganho, 20)
})
test('ruído rosa sai plano por terço de oitava e no nível certo', () => {
  const s = a.ruidoRosa(8, -20), t = a.porTercos(s).slice(2, 23)
  assert.ok(Math.max(...t) - Math.min(...t) < 4, `variou ${Math.max(...t) - Math.min(...t)}`)
  assert.ok(Math.abs(a.medir(s).medio + 20) < 1)
})
test('acha a sobra da sala e corta só ali', () => {
  const plana = a.cortesDaSala(a.respostaDaSala(sino(sino(a.ruidoRosa(8), 80, 3, 0.7), 8000, -4, 0.7)))
  assert.equal(plana.length, 0, JSON.stringify(plana))
  const c = a.cortesDaSala(a.respostaDaSala(sino(sino(sino(a.ruidoRosa(8), 80, 3, 0.7), 8000, -4, 0.7), 250, 9, 2)))
  assert.ok(c.length >= 1 && c.length <= 2, JSON.stringify(c))
  assert.ok(c.some((x) => x.f >= 200 && x.f <= 315 && x.g <= -3 && x.g >= -6), JSON.stringify(c))
})
test('microfonia: acha o apito, e não confunde com nota nem com ruído', () => {
  const fundo = a.ruidoRosa(3, -50)
  assert.ok(Math.abs(a.acharApito(somar(fundo, tom(2500, 3, 0.2))).f - 2500) < 10)
  assert.equal(a.acharApito(somar(fundo, tom(110, 3, 0.2), tom(220, 3, 0.1), tom(330, 3, 0.08))), null)
  assert.equal(a.acharApito(a.ruidoRosa(3, -20)), null)
})
