import { collection, doc, getDocs, updateDoc } from 'firebase/firestore'
import { db } from '../firebase/config'
import { acharCifra } from './score'
import { formatData } from './data'
import { musicasComBloco } from './blocos'

// O Stryx Mesa roda neste Mac e atende a banda no palco, sem internet. O
// navegador deixa um site https falar com o próprio computador (localhost)
const STRYX_MESA = 'http://localhost:4747/api/mac/receberShow'

export function montarShow(evento, repertorio, cifras) {
  const nome = `${evento.type === 'apresentacao' ? 'Show' : 'Ensaio'} ${formatData(evento.date, { curta: true }).replace('.,', ',')}`.trim()
  const lista = musicasComBloco(evento)
  const musicas = lista.map((s, i) => {
    const m = { ...s, ...(repertorio[s.id] || {}) } // tom e observações de hoje, não do dia em que o evento foi montado
    return {
      id: s.id, titulo: m.title, artista: m.artist || '', tom: m.tom || '', bpm: m.bpm || null, cantor: m.cantor || '',
      notas: m.notes || '', cifra: acharCifra(cifras, m.title, m.artist)?.content || '', bloco: s.blocoNome,
      emenda: Boolean(m.proxima) && m.proxima === lista[i + 1]?.id,
    }
  })
  return { versao: 1, evento: { id: evento.id, nome }, musicas }
}

// 'enviado' quando o Stryx Mesa recebeu; 'arquivo' quando ele não está
// aberto (ou o navegador não deixou) e o show foi baixado
export async function levarProShow(evento) {
  const [songs, cifras] = await Promise.all([getDocs(collection(db, 'songs')), getDocs(collection(db, 'cifras'))])
  const show = montarShow(evento, Object.fromEntries(songs.docs.map((d) => [d.id, d.data()])), cifras.docs.map((d) => d.data()))
  try {
    const r = await fetch(STRYX_MESA, { method: 'POST', headers: { 'content-type': 'application/json', 'x-stryx': '1' }, body: JSON.stringify(show) })
    const { ok, endereco, erro } = await r.json()
    if (!ok) throw new Error(erro)
    // Vira o atalho no Modo palco de todo mundo
    if (/^http:\/\/[\w-]+\.local:\d+$/.test(endereco || '')) updateDoc(doc(db, 'ensaios', evento.id), { palcoDoShow: endereco }).catch(() => {})
    return { como: 'enviado', musicas: show.musicas.length }
  } catch {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(show)], { type: 'application/json' }))
    a.download = `${show.evento.nome.replace(/[^\p{L}\p{N}]+/gu, '-')}.show.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    return { como: 'arquivo', musicas: show.musicas.length }
  }
}
