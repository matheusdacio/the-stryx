// Grava e toca pela USB da mesa, usando a ponte. Um de cada vez
import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const ERROS = {
  2: 'O Mac não deixou ouvir a mesa. Libere o Microfone pro Stryx Mesa em Ajustes > Privacidade e Segurança.',
  3: 'Não achei o som da mesa na USB.', 4: 'O som da mesa não abriu.', 5: 'Não chegou som nesse canal. Confira o cabo e o phantom.',
  6: 'O Mac não conseguiu guardar a gravação. Veja se tem espaço.', 7: 'O Mac não deu conta de gravar tudo. Feche outros programas e grave de novo.',
  8: 'Essa gravação está com defeito.', 9: 'A mesa está em outra taxa de som. Ponha em 48 kHz, como na gravação.',
}
// O click fica com o som aberto, pra começar na hora em que pedem
export const abrirClick = (ponte) => (canais, aoCair) => {
  const p = spawn(ponte, ['click', canais.join(',')], { stdio: ['pipe', 'ignore', 'inherit'] })
  p.stdin.on('error', () => {})
  p.on('error', aoCair)
  p.on('close', aoCair)
  return { mandar: (l) => p.stdin.write(`${l}\n`), fechar: () => { p.off('close', aoCair); p.stdin.end() } }
}

const paraSom = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))

export class Som {
  constructor(ponte, pasta) {
    this.ponte = ponte
    this.entrada = join(pasta, 'tocando.f32')
    this.saida = join(pasta, 'gravado.f32')
    this.processo = null
  }

  rodar(args, aoAndar) {
    if (this.processo) throw new Error('Espere o som atual acabar.')
    return new Promise((ok, erro) => {
      const p = spawn(this.ponte, args, { stdio: ['ignore', 'pipe', 'inherit'] })
      this.processo = p
      this.parado = false
      p.stdout.on('data', (d) => d.toString().trim().split('\n').forEach((l) => aoAndar?.(l)))
      p.on('error', (e) => { this.processo = null; erro(e) })
      p.on('close', (c) => {
        this.processo = null
        if (this.parado) erro(new Error('Parado.'))
        else if (c) erro(new Error(ERROS[c] || 'O som falhou.'))
        else ok()
      })
    })
  }

  async gravar(canal, segundos, { ja = false, aoAndar } = {}) {
    try {
      await this.rodar(['gravar', String(canal), String(segundos), this.saida, ...(ja ? ['ja'] : [])], aoAndar)
      return paraSom(readFileSync(this.saida))
    } finally { rmSync(this.saida, { force: true }) }
  }

  // Com mic, devolve o que ele ouviu enquanto tocava
  async tocar(canais, som, mic) {
    writeFileSync(this.entrada, Buffer.from(som.buffer, som.byteOffset, som.byteLength))
    try {
      await this.rodar(['tocar', canais.join(','), this.entrada, ...(mic ? [String(mic), this.saida] : [])])
      return mic ? paraSom(readFileSync(this.saida)) : null
    } finally { rmSync(this.entrada, { force: true }); rmSync(this.saida, { force: true }) }
  }

  // A banda inteira: fica aberto até parar(). O andamento chega como 'pedindo',
  // 'indo' ou { t, picos }; fim devolve null ou o erro
  banda(args, aoAndar) {
    if (this.processo) throw new Error('Espere o som atual acabar.')
    const p = spawn(this.ponte, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    this.processo = p
    p.stdin.on('error', () => {})
    createInterface({ input: p.stdout }).on('line', (l) => {
      const [, t, picos] = /^t ([\d.]+)(?: (.+))?$/.exec(l) || []
      aoAndar(t === undefined ? l : { t: Number(t), ...(picos ? { picos: picos.split(',').map(Number) } : {}) })
    })
    const fim = new Promise((ok) => {
      p.on('error', (e) => { this.processo = null; ok(e) })
      p.on('close', (c) => { this.processo = null; ok(c ? new Error(ERROS[c] || 'O som falhou.') : null) })
    })
    return { fim, mandar: (l) => p.stdin.write(`${l}\n`), parar: () => { p.stdin.end(); return fim } }
  }
  gravarBanda(arquivo, aoAndar) { return this.banda(['gravarbanda', arquivo], aoAndar) }
  tocarBanda(arquivo, de, volumes, aoAndar) { return this.banda(['tocarbanda', arquivo, String(de), volumes.map((v) => v.toFixed(5)).join(',')], aoAndar) }

  parar() { this.parado = true; this.processo?.kill() }
}
