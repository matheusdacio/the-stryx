// Abre o Stryx Mesa com uma mesa de mentira, pra mexer nas telas sem a
// MR-18:  node mesa/app/teste/demo.js
import dgram from 'node:dgram'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { montar } from '../protocolo.js'
import { compilarPonte, iniciar } from '../servidor.js'
import { Simulada, SomFalso, clickFalso } from './simulada.js'

const sim = new Simulada()
await sim.pronta
const usb = dgram.createSocket('udp4')
usb.on('message', (m) => { if (m.toString() !== 'oi') sim.usb(m.toString()) })
await new Promise((ok) => usb.bind(0, '127.0.0.1', ok))
const pasta = mkdtempSync(join(tmpdir(), 'stryx-demo-'))
const ponte = compilarPonte(pasta)
const som = new SomFalso(sim)
som.nivel = { 8: -22, 1: 2, 13: -18 }
const app = await iniciar({
  porta: Number(process.env.STRYX_PORTA) || 4748, pasta, som, click: clickFalso([]), tempos: { trechoSeg: 0.4, ruidoSeg: 4 }, alvos: [{ host: '127.0.0.1', porta: sim.porta }],
  comandoUsb: [process.execPath, fileURLToPath(new URL('./ponte-falsa.js', import.meta.url)), String(usb.address().port)],
  desenharQr: (t) => execFileSync(ponte, ['qr', t], { encoding: 'utf8' }).trim().split('\n'),
})
app.show.receber({ evento: { id: 'demo', nome: 'Ensaio de sábado' }, musicas: [
  { titulo: 'Primeira Música', artista: 'Banda Exemplo', tom: 'Em', bpm: 128, cantor: 'Ana', notas: 'Final: refrão 2x, parada seca no 4', cifra: 'Em   C   G   D\nLetra de exemplo, só pra testar\nAm   C   Em', bloco: 'Bloco 1' },
  { titulo: 'Outra Canção com Nome Comprido', artista: 'Outra Banda', tom: 'A', bpm: 96, notas: 'Começa só com o baixo', bloco: 'Bloco 1', emenda: true },
  { titulo: 'Sem BPM', bloco: 'Bloco 2' }] })
// Alguém mexe por fora depois da primeira cópia, pra ver o aviso e a comparação
app.mesa.once('copia', () => {
  for (const [e, v] of [['/headamp/08/gain', 50.5 / 72], ['/ch/08/mix/05/level', 0.95], ['/ch/08/mix/fader', 1], ['/ch/09/mix/03/level', 0.6]]) {
    sim.estado.set(e, v)
    sim.s.send(montar(e, v), app.mesa.rede.address().port, '127.0.0.1')
  }
})
console.log(`Demonstração em http://localhost:${app.porta}/mac (celular: http://localhost:${app.porta}/)`)
