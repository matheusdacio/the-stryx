export const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent)

// Aparelho que pode ficar ligado na mesa de som (notebook/desktop, com
// entrada de áudio): no celular o "ouvido na mesa" nem aparece
export const podeOuvirAqui = () =>
  Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(window.matchMedia?.('(pointer: fine)').matches)
