// Decide, pelo volume que sai da mesa, quando a música está na reta final
// e quando ela acabou de verdade. Lógica pura (sem áudio nem React) pra dar
// pra testar alimentando níveis simulados.
//
// Fases:
//  esperando-inicio     a música atual ainda não começou (intervalo, fala)
//  tocando              começou; conta o tempo desde o primeiro som firme
//  terminando-anterior  a tela já passou pra próxima, mas a banda ainda
//                       termina a anterior; espera o silêncio do fim dela
//
// Eventos devolvidos por passo():
//  'comecou'            primeiro som firme da música atual
//  'reta-final'         faltam ~antecedenciaSeg pro fim previsto: avançar a
//                       tela mostrando o final da anterior
//  'fim'                silêncio depois de boa parte da música (acabou antes
//                       da reta final, ou ela não tem duração): avançar
//  'anterior-terminou'  a anterior acabou (silêncio, ou emendou direto)

export const PADRAO_OUVIDO = {
  limiarDb: -45, // abaixo disso conta como silêncio
  inicioSeg: 1.5, // som contínuo pra considerar que a música começou
  silencioSeg: 4, // silêncio pra considerar que a música acabou
  silencioFimAnteriorSeg: 1.5, // já na reta final, um respiro curto basta
  antecedenciaSeg: 20, // quanto antes do fim previsto a tela avança
  fracaoMinimaSilencio: 0.6, // silêncio antes disso é break, não fim
  minimoSemDuracaoSeg: 60, // idem, pra música sem duração cadastrada
  folgaEmendaSeg: 30, // sem silêncio até o fim previsto + isso = emendou
}

export function novoDetector() {
  return {
    fase: 'esperando-inicio',
    somDesde: null,
    silencioDesde: null,
    inicioEm: null,
    inicioSePassar: null,
    retaFinalCancelada: false,
    aguardandoSom: false,
  }
}

const segDesde = (desde, agora) => (desde === null ? 0 : (agora - desde) / 1000)

// nivelDb: volume atual (dBFS) · agora: ms · duracaoSeg: da música atual
// (null se não tiver) · podeAvancar: false na última música do evento
export function passo(est, { nivelDb, agora, duracaoSeg, podeAvancar = true }, cfg = PADRAO_OUVIDO) {
  const som = nivelDb > cfg.limiarDb
  const e = {
    ...est,
    somDesde: som ? (est.somDesde ?? agora) : null,
    silencioDesde: som ? null : (est.silencioDesde ?? agora),
    aguardandoSom: est.aguardandoSom && !som,
  }
  const silencio = segDesde(e.silencioDesde, agora)

  if (e.fase === 'esperando-inicio') {
    if (segDesde(e.somDesde, agora) >= cfg.inicioSeg) {
      return { estado: { ...e, fase: 'tocando', inicioEm: e.somDesde, retaFinalCancelada: false }, evento: 'comecou' }
    }
    return { estado: e, evento: null }
  }

  if (e.fase === 'tocando') {
    if (!podeAvancar) return { estado: e, evento: null }
    const tocouSeg = (agora - e.inicioEm) / 1000
    if (duracaoSeg && !e.retaFinalCancelada && tocouSeg >= duracaoSeg - cfg.antecedenciaSeg) {
      return {
        estado: { ...e, fase: 'terminando-anterior', inicioSePassar: agora + cfg.antecedenciaSeg * 1000 },
        evento: 'reta-final',
      }
    }
    const minimo = duracaoSeg ? duracaoSeg * cfg.fracaoMinimaSilencio : cfg.minimoSemDuracaoSeg
    if (!e.aguardandoSom && silencio >= cfg.silencioSeg && tocouSeg >= minimo) {
      return { estado: { ...e, fase: 'esperando-inicio', inicioEm: null }, evento: 'fim' }
    }
    return { estado: e, evento: null }
  }

  // terminando-anterior
  if (silencio >= cfg.silencioFimAnteriorSeg) {
    return { estado: { ...e, fase: 'esperando-inicio', inicioEm: null }, evento: 'anterior-terminou' }
  }
  if (agora >= e.inicioSePassar + cfg.folgaEmendaSeg * 1000) {
    // Nunca parou: emendou direto. A atual começou quando a anterior
    // deveria ter acabado
    return {
      estado: { ...e, fase: 'tocando', inicioEm: e.inicioSePassar, retaFinalCancelada: false },
      evento: 'anterior-terminou',
    }
  }
  return { estado: e, evento: null }
}

// Alguém trocou a música na mão. Com som rolando, quem toca ainda é a
// anterior (ou a banda já está na nova; o silêncio ou a folga dizem); sem
// som, a nova ainda não começou
export function trocaDeFora(est, agora) {
  if (est.somDesde !== null) {
    return { ...est, fase: 'terminando-anterior', inicioSePassar: agora, retaFinalCancelada: false }
  }
  return { ...est, fase: 'esperando-inicio', inicioEm: null, retaFinalCancelada: false }
}

// Avançou antes da hora e alguém voltou na mão: a música segue tocando do
// mesmo ponto, e só avança de novo quando o som voltar e parar de verdade
// (o silêncio que já está rolando era uma pausa, não o fim)
export function desfazerAvanco(estadoAntes, est) {
  return {
    ...estadoAntes,
    somDesde: est.somDesde,
    silencioDesde: est.silencioDesde,
    retaFinalCancelada: true,
    aguardandoSom: est.somDesde === null,
  }
}
