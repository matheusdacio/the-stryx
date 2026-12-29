// Faz o papel da ponte USB: repassa cada linha pra mesa simulada por UDP
import dgram from 'node:dgram'
import { createInterface } from 'node:readline'
import process from 'node:process'

const porta = Number(process.argv[2])
const s = dgram.createSocket('udp4')
let ligada = true
s.on('message', (m) => { const t = m.toString(); ligada = t !== 'desligada'; console.log(t) })
s.bind(0, '127.0.0.1', () => { s.send('oi', porta, '127.0.0.1'); console.log('ligada') })
createInterface({ input: process.stdin }).on('line', (l) => { if (ligada) s.send(l, porta, '127.0.0.1') })
  .on('close', () => setTimeout(() => process.exit(0), 50))
