#!/bin/zsh
# Monta o "Stryx Mesa.app":  mesa/mac/criar-app.sh [pasta de destino]
# Sem destino, vai pra ~/Applications. Não substitui um que esteja aberto
set -euo pipefail
aqui="${0:A:h}"
mesa="${aqui:h}"
destino="${1:-$HOME/Applications}/Stryx Mesa.app"
versao="$(git -C "$mesa" log -1 --format=%h 2>/dev/null || echo sem-git)"
if pgrep -f "$destino/Contents/" >/dev/null; then
  echo "O Stryx Mesa está aberto. Encerre e rode de novo."
  exit 1
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
app="$tmp/Stryx Mesa.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
swiftc -O -o "$app/Contents/MacOS/StryxMesa" "$aqui/StryxMesa.swift"
swiftc -O -o "$app/Contents/Resources/ponte" "$mesa/app/usb/ponte.swift"
cp -R "$mesa/app" "$app/Contents/Resources/app"
rm -rf "$app/Contents/Resources/app/teste"
cp "$mesa/LEIA-ME.md" "$app/Contents/Resources/"
echo '{ "type": "module" }' > "$app/Contents/Resources/package.json"

icone="$tmp/icone.iconset"
mkdir "$icone"
for t in 16 32 128 256 512; do
  sips -z $t $t "$mesa/../public/icon-512.png" --out "$icone/icon_${t}x${t}.png" >/dev/null
  [ $t -lt 512 ] && sips -z $((t * 2)) $((t * 2)) "$mesa/../public/icon-512.png" --out "$icone/icon_${t}x${t}@2x.png" >/dev/null
done
iconutil -c icns -o "$app/Contents/Resources/icone.icns" "$icone"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Stryx Mesa</string>
  <key>CFBundleDisplayName</key><string>Stryx Mesa</string>
  <key>CFBundleIdentifier</key><string>br.thestryx.mesa</string>
  <key>CFBundleExecutable</key><string>StryxMesa</string>
  <key>CFBundleIconFile</key><string>icone</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$versao</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>É por aqui que o som da mesa chega, pra regular os canais e as caixas.</string>
  <key>NSLocalNetworkUsageDescription</key><string>Pra achar a mesa e atender os celulares da banda no roteador.</string>
</dict></plist>
PLIST
codesign --force --deep -s - "$app"
mkdir -p "${destino:h}"
[ -d "$destino" ] && rm -rf "$destino"
mv "$app" "$destino"
echo "Pronto: $destino ($versao)"
