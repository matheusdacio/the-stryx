#!/bin/zsh
# Dois cliques abrem o Stryx Mesa. Feche a janela (ou Ctrl+C) pra encerrar
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo "Falta o Node neste Mac. Instale em https://nodejs.org e abra de novo."
  read -k 1 "?Aperte uma tecla pra fechar."
  exit 1
fi
if ! xcrun --find swiftc >/dev/null 2>&1; then
  echo "Faltam as ferramentas da Apple. Aceite a instalação que vai abrir e tente de novo."
  xcode-select --install
  exit 1
fi
exec node app/servidor.js
