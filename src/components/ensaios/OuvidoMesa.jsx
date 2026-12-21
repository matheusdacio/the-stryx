import { useState, useEffect, useRef } from 'react'
import { usePersistedState } from '../../hooks/usePersistedState'
import { PADRAO_OUVIDO, novoDetector, passo, trocaDeFora, desfazerAvanco } from '../../utils/fimDeMusica'
import { formatarDuracao } from '../../utils/duracao'

// Ouvido na mesa: escuta a entrada de áudio (a MR-18 pela USB, ou qualquer
// microfone) e avança a banda toda sozinho na reta final da música. Só faz
// sentido no aparelho ligado na mesa — no celular nem aparece (podeOuvirAqui)

const PARECE_MESA = /mr\s?-?18|xr\s?-?18|x\s?-?18|x\s?-?air|m\s?-?air|midas|behringer/i
const PISO_DB = -70

function nivelDb(analisador, buf) {
  analisador.getFloatTimeDomainData(buf)
  let soma = 0
  for (let i = 0; i < buf.length; i++) soma += buf[i] * buf[i]
  const rms = Math.sqrt(soma / buf.length)
  return rms > 0 ? Math.max(PISO_DB - 10, 20 * Math.log10(rms)) : PISO_DB - 10
}

const FASES = {
  'esperando-inicio': 'esperando a música começar',
  tocando: 'tocando',
  'terminando-anterior': 'terminando a anterior',
}

export default function OuvidoMesa({ musicaChave, idxAtual, duracaoSeg, podeAvancar, aoVivo, onAvancar, onAnteriorTerminou }) {
  const [cfg, setCfg] = usePersistedState('stryx-ouvido', {
    deviceId: '',
    canais: [],
    limiarDb: PADRAO_OUVIDO.limiarDb,
    antecedenciaSeg: PADRAO_OUVIDO.antecedenciaSeg,
  })
  const [ligado, setLigado] = useState(false)
  const [aberto, setAberto] = useState(false)
  const [erro, setErro] = useState('')
  const [dispositivos, setDispositivos] = useState([])
  const [niveis, setNiveis] = useState([])
  const [status, setStatus] = useState({ fase: 'esperando-inicio', tocouSeg: 0 })

  // O intervalo de leitura vive mais que um render: lê props e config
  // sempre pela versão mais nova
  const atual = useRef({})
  useEffect(() => {
    atual.current = { cfg, setCfg, duracaoSeg, podeAvancar, aoVivo, onAvancar, onAnteriorTerminou, idxAtual, aberto }
  })
  const detector = useRef(novoDetector())
  const avancoProprio = useRef(null)

  // Liga o áudio: pede a entrada sem os "tratamentos de voz" do navegador
  // (cancelamento de eco, redutor de ruído e ganho automático mascaram
  // justamente o silêncio que a gente quer medir)
  useEffect(() => {
    if (!ligado) return
    // setCfg muda de identidade a cada render: lido pela ref pra não
    // reabrir o áudio à toa
    const { setCfg: gravarCfg } = atual.current
    let cancelado = false
    let stream = null
    let ctx = null
    let timer = null

    const iniciar = async () => {
      setErro('')
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: cfg.deviceId ? { exact: cfg.deviceId } : undefined,
            channelCount: { ideal: 18 },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        })
      } catch (e) {
        if (cancelado) return
        if (e.name === 'OverconstrainedError' || e.name === 'NotFoundError') {
          setErro('A entrada escolhida não está disponível (a mesa desligou ou o cabo saiu?). Escolha outra abaixo.')
          if (cfg.deviceId) gravarCfg((c) => ({ ...c, deviceId: '' }))
        } else if (e.name === 'NotAllowedError') {
          setErro('O navegador não deixou usar a entrada de áudio. Libere o microfone deste site nas configurações do navegador.')
        } else {
          setErro('Não deu pra abrir a entrada de áudio.')
        }
        setLigado(false)
        return
      }
      if (cancelado) { stream.getTracks().forEach((t) => t.stop()); return }

      // Os nomes das entradas só aparecem depois da permissão
      const lista = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
      if (cancelado) return
      setDispositivos(lista)
      const track = stream.getAudioTracks()[0]
      if (!cfg.deviceId) {
        const mesa = lista.find((d) => PARECE_MESA.test(d.label))
        if (mesa && mesa.deviceId !== track.getSettings().deviceId) {
          // Achou a mesa: reabre já nela (troca o deviceId e o efeito reinicia)
          gravarCfg((c) => ({ ...c, deviceId: mesa.deviceId }))
          return
        }
      }
      track.addEventListener('ended', () => {
        setErro('A entrada de áudio caiu (a mesa desligou ou o cabo saiu?).')
        setLigado(false)
      })

      const n = track.getSettings().channelCount || 2
      ctx = new AudioContext()
      const fonte = ctx.createMediaStreamSource(stream)
      const divisor = ctx.createChannelSplitter(n)
      fonte.connect(divisor)
      const analisadores = Array.from({ length: n }, (_, i) => {
        const a = ctx.createAnalyser()
        a.fftSize = 2048
        divisor.connect(a, i)
        return a
      })
      const buf = new Float32Array(2048)
      detector.current = novoDetector()
      avancoProprio.current = null
      let tique = 0

      timer = setInterval(() => {
        const p = atual.current
        const porCanal = analisadores.map((a) => nivelDb(a, buf))
        const escolhidos = p.cfg.canais.filter((c) => c < n)
        const nivel = Math.max(...(escolhidos.length ? escolhidos.map((c) => porCanal[c]) : porCanal))
        const agora = Date.now()
        const antes = detector.current
        const { estado, evento } = passo(antes, {
          nivelDb: nivel,
          agora,
          duracaoSeg: p.duracaoSeg || null,
          podeAvancar: p.podeAvancar && p.aoVivo,
        }, { ...PADRAO_OUVIDO, limiarDb: p.cfg.limiarDb, antecedenciaSeg: p.cfg.antecedenciaSeg })
        detector.current = estado

        if (evento === 'reta-final' || evento === 'fim') {
          avancoProprio.current = { de: p.idxAtual, para: p.idxAtual + 1, em: agora, estadoAntes: antes, chegou: false }
          p.onAvancar(evento === 'reta-final')
        } else if (evento === 'anterior-terminou') {
          p.onAnteriorTerminou()
        }

        tique++
        if (p.aberto && tique % 2 === 0) setNiveis(porCanal)
        if (tique % 5 === 0) {
          setStatus({
            fase: estado.fase,
            tocouSeg: estado.fase === 'tocando' ? Math.round((agora - estado.inicioEm) / 1000) : 0,
          })
        }
      }, 100)
    }
    iniciar()

    return () => {
      cancelado = true
      clearInterval(timer)
      stream?.getTracks().forEach((t) => t.stop())
      ctx?.close()
    }
  }, [ligado, cfg.deviceId])

  // A música mudou. Se foi o próprio ouvido, só confirma. Se alguém voltou
  // logo depois de um avanço do ouvido, ele errou: desfaz e espera o som
  // parar. Qualquer outra troca na mão recomeça a escuta da nova música
  const chaveAnterior = useRef(musicaChave)
  useEffect(() => {
    if (chaveAnterior.current === musicaChave) return
    chaveAnterior.current = musicaChave
    if (!ligado) return
    const av = avancoProprio.current
    const agora = Date.now()
    if (av && !av.chegou && idxAtual === av.para) {
      avancoProprio.current = { ...av, chegou: true }
      return
    }
    if (av?.chegou && idxAtual === av.de && agora - av.em < 120000) {
      detector.current = desfazerAvanco(av.estadoAntes, detector.current)
      avancoProprio.current = null
      return
    }
    avancoProprio.current = null
    detector.current = trocaDeFora(detector.current, agora)
    // Trocou no silêncio: não tem anterior terminando, tira o aviso
    if (detector.current.fase === 'esperando-inicio') atual.current.onAnteriorTerminou?.()
  }, [musicaChave, idxAtual, ligado])

  const rotuloChip = !ligado
    ? '👂 Mesa'
    : status.fase === 'tocando' && duracaoSeg
      ? `👂 ${formatarDuracao(status.tocouSeg) || '0:00'} / ${formatarDuracao(duracaoSeg)}`
      : status.fase === 'tocando'
        ? `👂 ${formatarDuracao(status.tocouSeg) || '0:00'}`
        : status.fase === 'terminando-anterior' ? '👂 terminando' : '👂 ouvindo'

  const largura = (db) => `${Math.max(0, Math.min(100, ((db - PISO_DB) / -PISO_DB) * 100))}%`
  const alternarCanal = (c) =>
    setCfg((atualCfg) => ({
      ...atualCfg,
      canais: atualCfg.canais.includes(c) ? atualCfg.canais.filter((x) => x !== c) : [...atualCfg.canais, c].sort((a, b) => a - b),
    }))

  return (
    <>
      <button
        className={`perf-ouvido-chip ${ligado ? 'on' : ''} ${erro ? 'erro' : ''}`}
        onClick={() => setAberto(true)}
        title="Ouvir a mesa e avançar a banda sozinho na reta final da música"
      >
        {erro ? '👂 ⚠' : rotuloChip}
      </button>

      {aberto && (
        <div className="perf-lista-overlay" onClick={() => setAberto(false)}>
          <div className="perf-ouvido" onClick={(e) => e.stopPropagation()}>
            <div className="perf-ouvido-topo">
              <h3>👂 Ouvir a mesa</h3>
              <button className="perf-close" aria-label="Fechar" onClick={() => setAberto(false)}>✕</button>
            </div>
            <p className="perf-ouvido-dica">
              Avança a banda toda sozinho uns {cfg.antecedenciaSeg}s antes do fim previsto da música (contando de quando o
              som começou), e o final dela fica à vista de todo mundo. Se o som parar antes, avança na hora. Avançou cedo
              demais? Qualquer um aperta ‹ Anterior e o ouvido espera o som parar de verdade.
            </p>

            <button className={`perf-nav-btn ${ligado ? '' : 'primary'}`} onClick={() => setLigado(!ligado)}>
              {ligado ? 'Parar de ouvir' : 'Começar a ouvir'}
            </button>
            {erro && <p className="perf-ouvido-aviso">{erro}</p>}
            {ligado && !aoVivo && (
              <p className="perf-ouvido-aviso">Você está em "Só eu": volte pro Ao vivo pra o ouvido levar a banda.</p>
            )}
            {ligado && !duracaoSeg && (
              <p className="perf-ouvido-aviso">Esta música não tem duração cadastrada: só avança quando o som parar.</p>
            )}
            {ligado && (
              <p className="perf-ouvido-status">
                Agora: {FASES[status.fase]}
                {status.fase === 'tocando' && ` · ${formatarDuracao(status.tocouSeg) || '0:00'}`}
                {status.fase === 'tocando' && duracaoSeg ? ` de ${formatarDuracao(duracaoSeg)}` : ''}
              </p>
            )}

            {dispositivos.length > 0 && (
              <label className="perf-ouvido-campo">
                Entrada
                <select value={cfg.deviceId} onChange={(e) => setCfg((c) => ({ ...c, deviceId: e.target.value }))}>
                  <option value="">Padrão do sistema</option>
                  {dispositivos.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label || 'Entrada sem nome'}</option>
                  ))}
                </select>
              </label>
            )}

            {ligado && niveis.length > 0 && (
              <div className="perf-ouvido-canais">
                <p className="perf-ouvido-legenda">
                  Canais que contam (os de instrumento, não a voz: alguém falando entre as músicas não pode segurar a
                  tela). Nenhum marcado = todos.
                </p>
                {niveis.map((db, c) => (
                  <label key={c} className="perf-ouvido-canal">
                    <input type="checkbox" checked={cfg.canais.includes(c)} onChange={() => alternarCanal(c)} />
                    <span className="perf-ouvido-num">{c + 1}</span>
                    <span className="perf-ouvido-medidor">
                      <span className={`perf-ouvido-barra ${db > cfg.limiarDb ? 'som' : ''}`} style={{ width: largura(db) }} />
                      <span className="perf-ouvido-limiar" style={{ left: largura(cfg.limiarDb) }} />
                    </span>
                    <span className="perf-ouvido-db">{db <= PISO_DB ? '—' : Math.round(db)}</span>
                  </label>
                ))}
              </div>
            )}

            <label className="perf-ouvido-campo">
              Silêncio abaixo de {cfg.limiarDb} dB
              <input
                type="range" min={-70} max={-20} step={1}
                value={cfg.limiarDb}
                onChange={(e) => setCfg((c) => ({ ...c, limiarDb: Number(e.target.value) }))}
              />
            </label>
            <label className="perf-ouvido-campo">
              Avançar antes do fim previsto
              <select
                value={cfg.antecedenciaSeg}
                onChange={(e) => setCfg((c) => ({ ...c, antecedenciaSeg: Number(e.target.value) }))}
              >
                {[10, 15, 20, 30, 45].map((s) => <option key={s} value={s}>{s}s</option>)}
              </select>
            </label>
          </div>
        </div>
      )}
    </>
  )
}
