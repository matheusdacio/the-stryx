export const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent)

// Notebook ou desktop: é nele que o Stryx Mesa roda
export const ehComputador = Boolean(window.matchMedia?.('(pointer: fine)').matches)
