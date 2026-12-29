import { useEffect, useState } from 'react'
import { collection, deleteField, doc, getDocs, updateDoc } from 'firebase/firestore'
import { db } from '../../firebase/config'
import { showToast } from '../../utils/toast'

// Quem pode passar de música pra banda toda, neste evento. Sem nada marcado
// no evento (trocam vazio), todos podem
export default function QuemTroca({ eventId, trocam }) {
  const [membros, setMembros] = useState(null)
  useEffect(() => {
    getDocs(collection(db, 'members'))
      .then((s) => setMembros(s.docs.map((d) => d.data()).filter((m) => m.firebaseUid).sort((a, b) => (a.name || '').localeCompare(b.name || ''))))
      .catch(() => showToast('Não deu pra buscar a banda agora. Confere a internet.'))
  }, [])
  if (!membros) return <p className="perf-quem">Buscando a banda…</p>

  const marcados = trocam || membros.map((m) => m.firebaseUid)
  const mudar = (uid) => {
    const novos = marcados.includes(uid) ? marcados.filter((u) => u !== uid) : [...marcados, uid]
    if (!novos.length) { showToast('Deixa pelo menos uma pessoa podendo trocar.'); return }
    const todos = membros.every((m) => novos.includes(m.firebaseUid))
    updateDoc(doc(db, 'ensaios', eventId), { trocam: todos ? deleteField() : novos })
      .catch(() => showToast('Não deu pra salvar agora. Confere a internet e tenta de novo.'))
  }
  return (
    <fieldset className="perf-quem">
      <legend>Quem pode trocar pra banda toda</legend>
      {membros.map((m) => (
        <label key={m.firebaseUid}>
          <input type="checkbox" checked={marcados.includes(m.firebaseUid)} onChange={() => mudar(m.firebaseUid)} />
          {m.name}
        </label>
      ))}
    </fieldset>
  )
}
