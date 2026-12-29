import { useState, useEffect, useRef, Fragment } from 'react'
import { collection, doc, onSnapshot, updateDoc, deleteField } from 'firebase/firestore'
import { db } from '../../firebase/config'
import { useAuth } from '../../contexts/AuthContext'
import { DOMINIOS } from '../../utils/dominio'
import MetronomeButton from '../setlist/MetronomeButton'
import { useFecharComVoltar } from '../../hooks/useFecharComVoltar'
import { acharCifra } from '../../utils/score'
import { formatData, formatHorario } from '../../utils/data'
import { musicasComBloco } from '../../utils/blocos'
import { getYouTubeId } from '../../utils/youtube'
import { showToast } from '../../utils/toast'
import { firstName } from '../../utils/members'
import QuemTroca from './QuemTroca'

export default function PerformanceMode({ event, onClose }) {
  useFecharComVoltar(onClose)
  const { user } = useAuth()
  const [repertorio, setRepertorio] = useState(null)
  // Volta pra onde parou: sair (ou cair da tela) no meio do set e reabrir
  // não deveria empurrar de volta pra música 1
  const [idx, setIdx] = useState(() => {
    try {
      const salvo = sessionStorage.getItem(`perf-idx-${event.id}`)
      return salvo ? Number(salvo) : 0
    } catch {
      return 0
    }
  })
  const [mostrarLista, setMostrarLista] = useState(false)

  useEffect(() => {
    try { sessionStorage.setItem(`perf-idx-${event.id}`, String(idx)) } catch { /* sem storage, segue sem lembrar */ }
  }, [idx, event.id])

  // O evento guarda um retrato das músicas (título, artista, BPM) de quando
  // foi montado. Tom e observações mudam no repertório, então lemos de lá e
  // caímos no retrato se a música tiver sido removida do setlist
  useEffect(() => {
    return onSnapshot(collection(db, 'songs'), (snap) => {
      const map = {}
      snap.docs.forEach((d) => { map[d.id] = d.data() })
      setRepertorio(map)
    })
  }, [])

  // Cifra por título+artista (F88) — quem depende dela hoje sai do palco,
  // busca na aba Cifras e perde a posição do set
  const [cifras, setCifras] = useState([])
  useEffect(() => {
    return onSnapshot(collection(db, 'cifras'), (snap) =>
      setCifras(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
    )
  }, [])
  // Mesma preferência de tamanho de letra ajustada na Cifra (localStorage
  // compartilhado) — quem já achou o tamanho ideal lendo em casa não
  // precisa reajustar no palco
  const [cifraFs] = useState(() => {
    try {
      const salvo = Number(localStorage.getItem('stryx-cifra-fs'))
      return salvo >= 0.7 && salvo <= 1.6 ? salvo : null
    } catch {
      return null
    }
  })

  // O repertório fica congelado no que era quando o palco abriu (mudar a
  // lista sob os pés trocaria a música atual no meio da execução) — mas
  // se o líder editar o evento durante o show, um aviso oferece atualizar
  const [setlistAtivo, setSetlistAtivo] = useState(musicasComBloco(event))
  const [setlistAoVivo, setSetlistAoVivo] = useState(null)
  // Música atual da banda, compartilhada no próprio evento. Quem pode
  // trocar (todos, se ninguém configurou) leva todos os aparelhos junto
  const [palco, setPalco] = useState(null)
  // Endereço do Stryx Mesa, quando o evento foi levado pro show
  const [palcoDoShow, setPalcoDoShow] = useState(event.palcoDoShow || null)
  const [trocam, setTrocam] = useState(event.trocam || null)
  const possoTrocar = !trocam || trocam.includes(user.uid)
  const [verQuemTroca, setVerQuemTroca] = useState(false)
  // Acabou de chegar uma troca de outra pessoa (2s)
  const ultimaTroca = useRef({ em: undefined, agora: false })
  useEffect(() => {
    return onSnapshot(doc(db, 'ensaios', event.id), (snap) => {
      if (!snap.exists()) return
      const dados = snap.data()
      setSetlistAoVivo(musicasComBloco({ id: snap.id, ...dados }))
      const novo = dados.palco || null
      const u = ultimaTroca.current
      if (u.em !== undefined && novo?.em !== u.em) {
        u.agora = true
        clearTimeout(u.timer)
        u.timer = setTimeout(() => { u.agora = false }, 2000)
      }
      u.em = novo?.em ?? null
      setTrocam(dados.trocam || null)
      setPalco(novo)
      setPalcoDoShow(dados.palcoDoShow || null)
    })
  }, [event.id])
  // Escolher pela lista ou arrastar a tela é só pra olhar ("Só eu"): não mexe
  // na tela dos outros. Voltar retoma a da banda
  const [seguindo, setSeguindo] = useState(true)
  const repertorioMudou = setlistAoVivo &&
    JSON.stringify(setlistAoVivo.map((s) => s.id)) !== JSON.stringify(setlistAtivo.map((s) => s.id))
  const aplicarAtualizacao = () => {
    const atualIdSong = setlistAtivo[idxAtual]?.id
    const novoIndex = setlistAoVivo.findIndex((s) => s.id === atualIdSong)
    setSetlistAtivo(setlistAoVivo)
    setIdx(novoIndex >= 0 ? novoIndex : Math.min(idxAtual, setlistAoVivo.length - 1))
  }

  const setlist = setlistAtivo.map((s) => ({ ...s, ...(repertorio?.[s.id] || {}) }))
  const multiBlocos = new Set(setlist.map((s) => s.blocoId)).size > 1

  // idx restaurado do sessionStorage pode não caber mais (o repertório
  // encolheu desde a última vez) — nunca deixa current vir undefined
  const idxLocal = Math.max(0, Math.min(idx, setlist.length - 1))
  // A posição da banda vale pelo id da música: quem ainda não aplicou uma
  // edição do repertório tem os índices deslocados
  let idxDoPalco = null
  if (palco?.songId) {
    if (setlist[palco.idx]?.id === palco.songId) idxDoPalco = palco.idx
    else {
      const achado = setlist.findIndex((s) => s.id === palco.songId)
      if (achado >= 0) idxDoPalco = achado
    }
  }
  const aoVivo = seguindo && idxDoPalco !== null
  const idxAtual = aoVivo ? idxDoPalco : idxLocal
  const current = setlist[idxAtual]
  const anterior = idxAtual > 0 ? setlist[idxAtual - 1] : null
  const next = setlist[idxAtual + 1] || null
  const cifraAtual = current ? acharCifra(cifras, current.title, current.artist) : null
  const videoId = current ? getYouTubeId(current.videoUrl) : null

  const [mostrarCifra, setMostrarCifra] = useState(false)
  const [tocandoVideo, setTocandoVideo] = useState(false)
  // Trocar de música fecha a cifra e o vídeo da anterior — senão parece que
  // é da música que está tocando agora
  const [idxDaCifraAberta, setIdxDaCifraAberta] = useState(idxAtual)
  if ((mostrarCifra || tocandoVideo) && idxAtual !== idxDaCifraAberta) {
    setIdxDaCifraAberta(idxAtual)
    setMostrarCifra(false)
    setTocandoVideo(false)
  }

  // Mesmo voto do card no Setlist: tocar de novo no nível já marcado desfaz
  const meuDominio = current?.dominio?.[user.uid]?.level
  const votarDominio = (level) => {
    const ref = doc(db, 'songs', current.id)
    const gravacao = meuDominio === level
      ? updateDoc(ref, { [`dominio.${user.uid}`]: deleteField() })
      : updateDoc(ref, {
          [`dominio.${user.uid}`]: {
            userName: user.displayName || user.email,
            level,
            at: new Date().toISOString(),
          },
        })
    gravacao.catch(() => alert('Não deu pra salvar agora. Confere a internet e tenta de novo.'))
  }

  // Grava o alvo (a música), não "avança um", e ignora quem apertou logo
  // depois de outra pessoa: dois toques juntos no fim da música valem um
  const levarTodos = (novoIdx, { anteriorTocando = false } = {}) => {
    const alvo = setlist[novoIdx]
    if (!alvo) return
    if (palco?.por !== user.uid && ultimaTroca.current.agora) {
      setSeguindo(true)
      showToast(`${palco?.nome || 'Alguém'} já trocou.`)
      return
    }
    setIdx(novoIdx)
    setSeguindo(true)
    updateDoc(doc(db, 'ensaios', event.id), {
      palco: {
        songId: alvo.id, idx: novoIdx, anteriorTocando, em: new Date().toISOString(),
        por: user.uid, nome: firstName(user.displayName || user.email),
      },
    }).catch(() => showToast('Não deu pra levar a banda junto. Confere a internet.'))
  }
  const olhar = (novoIdx) => {
    if (!setlist[novoIdx]) return
    setIdx(novoIdx)
    setSeguindo(novoIdx === idxDoPalco)
  }
  // Avançar uma: a anterior pode ainda estar terminando, então o final
  // dela fica à vista
  const andar = (passo) => {
    if (seguindo && possoTrocar) levarTodos(idxAtual + passo, { anteriorTocando: passo === 1 })
    else olhar(idxAtual + passo)
  }
  const goNext = () => andar(1)
  const goPrev = () => andar(-1)

  const alternarSeguir = () => {
    if (seguindo) setIdx(idxAtual) // o "só eu" começa de onde a banda está
    setSeguindo(!seguindo)
  }

  // Final da anterior: some sozinho em 45s, ou no ✕
  const [fimOcultoEm, setFimOcultoEm] = useState(null)
  const anteriorTocando = aoVivo && palco?.anteriorTocando && fimOcultoEm !== palco.em
  useEffect(() => {
    if (!palco?.anteriorTocando) return
    const t = setTimeout(() => setFimOcultoEm(palco.em), 45000)
    return () => clearTimeout(t)
  }, [palco?.anteriorTocando, palco?.em])

  // Swipe horizontal em vez de toque simples — a área central é quase a
  // tela inteira, e um toque só (pra acordar a tela, ajeitar o pedestal,
  // ler o tom ou as observações) pulava a música no meio do set
  const touchStartX = useRef(null)
  const onTouchStart = (e) => { touchStartX.current = e.touches[0].clientX }
  const onTouchEnd = (e) => {
    if (touchStartX.current === null) return
    const delta = e.changedTouches[0].clientX - touchStartX.current
    touchStartX.current = null
    if (delta <= -60) olhar(idxAtual + 1)
    else if (delta >= 60) olhar(idxAtual - 1)
  }

  // Teclado: setas navegam (Esc sai via useFecharComVoltar). Os handlers
  // mudam a cada render (dependem da posição da banda), então o listener
  // lê sempre a versão mais nova por ref em vez de se reinscrever
  const navRef = useRef({ goNext, goPrev })
  useEffect(() => { navRef.current = { goNext, goPrev } })
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight' || e.key === ' ') navRef.current.goNext()
      else if (e.key === 'ArrowLeft') navRef.current.goPrev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Tenta fullscreen do navegador (melhor no palco); ignora se bloqueado
  useEffect(() => {
    document.documentElement.requestFullscreen?.().catch(() => {})
    return () => {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    }
  }, [])

  // Mantém a tela acesa com o celular apoiado no pedestal. O metrônomo é
  // Web Audio, não vídeo — não aciona o wake lock automático de mídia do
  // navegador sozinho. O navegador libera o lock quando a aba perde o foco
  // (troca de app, tela bloqueia), então pede de novo ao voltar.
  useEffect(() => {
    let lock = null
    const pedir = async () => {
      try {
        lock = await navigator.wakeLock?.request('screen')
      } catch {
        // Sem suporte, ou o navegador recusou — a tela apaga no tempo normal
      }
    }
    pedir()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') pedir()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      lock?.release?.()
    }
  }, [])

  if (!current) return null

  const horarioEvento = formatHorario(event.horaInicio, event.horaFim)

  return (
    <div className="perf-overlay">
      {/* Topo: progresso e sair */}
      <div className="perf-top">
        <button className="perf-progress" onClick={() => setMostrarLista(!mostrarLista)} title="Pular pra outra música">
          {idxAtual + 1} / {setlist.length} <span aria-hidden="true">▾</span>
        </button>
        <button
          className={`perf-sync ${seguindo ? 'on' : 'solo'}`}
          onClick={alternarSeguir}
          title={seguindo
            ? `Todos juntos${possoTrocar ? ': Próxima e Anterior mudam a tela da banda toda' : ''}. Toque pra navegar só no seu aparelho`
            : 'Só você está vendo esta música. Toque pra voltar pra da banda'}
        >
          {seguindo ? '🔗 Todos juntos' : '👤 Só eu · voltar'}
        </button>
        <span className="perf-event-name">
          {event.type === 'apresentacao' ? '🎤' : '🎸'} {formatData(event.date, { curta: true })}
          {horarioEvento ? ` · ${horarioEvento}` : ''}
          {event.location ? ` · ${event.location}` : ''}
        </span>
        <button className="perf-close" aria-label="Sair do modo palco" title="Sair do modo palco" onClick={onClose}>✕</button>
      </div>

      {palcoDoShow && (
        <a className="perf-show" href={palcoDoShow} target="_blank" rel="noreferrer">
          🎧 No show, use o palco da mesa: retorno, Falar e click
        </a>
      )}

      {possoTrocar && !seguindo && idxAtual !== idxDoPalco && (
        <button type="button" className="perf-show" onClick={() => levarTodos(idxAtual)}>Levar todos pra esta</button>
      )}

      {repertorioMudou && (
        <button className="perf-update-chip" onClick={aplicarAtualizacao}>
          Repertório atualizado · aplicar
        </button>
      )}

      {mostrarLista && (
        <div className="perf-lista-overlay" onClick={() => setMostrarLista(false)}>
          <ol className="perf-lista">
            {setlist.map((s, i) => (
              <Fragment key={s.id || i}>
                {multiBlocos && (i === 0 || s.blocoId !== setlist[i - 1].blocoId) && (
                  <li className="perf-lista-bloco">{s.blocoNome}</li>
                )}
                <li>
                  <button
                    className={`perf-lista-item ${i === idxAtual ? 'active' : ''}`}
                    onClick={(e) => { e.stopPropagation(); olhar(i); setMostrarLista(false) }}
                  >
                    <span className="perf-lista-pos">{i + 1}</span>
                    {s.title}
                    {s.artist && <span className="perf-next-artist"> — {s.artist}</span>}
                  </button>
                </li>
              </Fragment>
            ))}
            {possoTrocar && (
              <li onClick={(e) => e.stopPropagation()}>
                {verQuemTroca
                  ? <QuemTroca eventId={event.id} trocam={trocam} />
                  : <button type="button" className="perf-show" onClick={() => setVerQuemTroca(true)}>Quem pode trocar: {trocam ? `${trocam.length} ${trocam.length === 1 ? 'pessoa' : 'pessoas'}` : 'todos'}</button>}
              </li>
            )}
          </ol>
        </div>
      )}

      {/* Música atual */}
      <div className="perf-current" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {anteriorTocando && anterior?.notes && (
          <div className="perf-fim-anterior" onClick={(e) => e.stopPropagation()}>
            <div className="perf-fim-anterior-topo">
              <span>⏹ Terminando · {anterior.title}</span>
              <button type="button" aria-label="Esconder o final da anterior" onClick={() => setFimOcultoEm(palco.em)}>✕</button>
            </div>
            <p className="perf-fim-anterior-notas">{anterior.notes}</p>
          </div>
        )}
        <p className="perf-now-label">
          {anteriorTocando ? 'Em seguida' : 'Tocando agora'}{multiBlocos && ` · ${current.blocoNome}`}
        </p>
        <h1 className="perf-title">{current.title}</h1>
        {current.artist && <p className="perf-artist">{current.artist}</p>}
        {current.cantor && <p className="perf-cantor">🎤 {current.cantor}</p>}
        <div className="perf-chips">
          {current.tom && <span className="perf-tom">♪ {current.tom}</span>}
          {current.bpm && (
            <span className="perf-bpm" onClick={(e) => e.stopPropagation()}>
              <MetronomeButton bpm={current.bpm} />
            </span>
          )}
          {videoId && (
            <button
              className="perf-cifra-toggle"
              onClick={(e) => { e.stopPropagation(); setTocandoVideo(true) }}
            >
              ▶ Tocar
            </button>
          )}
          {cifraAtual && (
            <button
              className="perf-cifra-toggle"
              onClick={(e) => { e.stopPropagation(); setMostrarCifra(!mostrarCifra) }}
            >
              📄 {mostrarCifra ? 'Fechar cifra' : 'Cifra'}
            </button>
          )}
        </div>
        {repertorio?.[current.id] && (
          <div className="perf-dominio" onClick={(e) => e.stopPropagation()}>
            {DOMINIOS.map((d) => (
              <button
                key={d.value}
                type="button"
                className={`btn-diff ${meuDominio === d.value ? 'active' : ''}`}
                style={meuDominio === d.value ? { background: d.bg, borderColor: d.color, color: d.color } : {}}
                aria-pressed={meuDominio === d.value}
                onClick={() => votarDominio(d.value)}
              >
                {d.label}
              </button>
            ))}
          </div>
        )}
        {current.notes && <p className="perf-notes">{current.notes}</p>}
        {mostrarCifra && cifraAtual && (
          <pre
            className="perf-cifra-content"
            onClick={(e) => e.stopPropagation()}
            style={cifraFs ? { '--cifra-fs': `${cifraFs}rem` } : undefined}
          >
            {cifraAtual.content || 'Sem conteúdo.'}
          </pre>
        )}
      </div>

      {/* Próxima música */}
      <div className="perf-next">
        {next ? (
          <>
            <p className="perf-next-label">
              {current.proxima === next.id
                ? 'Próxima · emenda direto ⛓'
                : next.blocoId !== current.blocoId ? `Próxima · abre o ${next.blocoNome}` : 'Próxima'}
            </p>
            <p className="perf-next-title">
              {next.title}
              {next.artist && <span className="perf-next-artist"> — {next.artist}</span>}
              {next.tom && <span className="perf-next-bpm"> · ♪ {next.tom}</span>}
              {next.bpm && <span className="perf-next-bpm"> · {next.bpm} BPM</span>}
              {next.cantor && <span className="perf-next-bpm"> · 🎤 {next.cantor}</span>}
            </p>
          </>
        ) : (
          <p className="perf-next-label">🏁 Última música do evento!</p>
        )}
      </div>

      {/* Navegação */}
      <div className="perf-nav">
        <button className="perf-nav-btn" onClick={goPrev} disabled={idxAtual === 0}>‹ Anterior</button>
        <button className="perf-nav-btn primary" onClick={goNext} disabled={idxAtual === setlist.length - 1}>Próxima ›</button>
      </div>

      {tocandoVideo && videoId && (
        <div className="modal-overlay" onClick={() => setTocandoVideo(false)}>
          <div className="modal modal-large" onClick={(e) => e.stopPropagation()}>
            <div className="video-inline">
              <iframe
                src={`https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1`}
                title={current.title}
                allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: 12, width: '100%' }}
              onClick={() => setTocandoVideo(false)}
            >
              ✕ Fechar vídeo
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
