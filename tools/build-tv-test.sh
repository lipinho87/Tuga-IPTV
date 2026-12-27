#!/usr/bin/env bash
# Compila a app para o teste de tools/test-tv-app.py: usa o servidor simulado e uma chave de
# licença criada na hora. Altera DeviceLicenseClient.java, por isso só deve correr no GitHub Actions.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "Só para o GitHub Actions."; exit 1; }
cd "$(dirname "$0")/.."
mkdir -p dist
openssl genrsa -out dist/licenca-de-teste.pem 2048
public=$(openssl rsa -in dist/licenca-de-teste.pem -pubout -outform DER | base64 -w0)
client=app/src/main/java/pt/novoiptv/app/DeviceLicenseClient.java
sed -i "s|PUBLIC_KEY = \"[^\"]*\"|PUBLIC_KEY = \"$public\"|" "$client"
grep -qF "$public" "$client"
./gradlew :app:assembleDebug --no-daemon -PtugaApiBaseUrl=http://127.0.0.1:18080
cp app/build/outputs/apk/debug/app-debug.apk dist/teste.apk
ffmpeg -v error -y -f lavfi -i testsrc=size=640x360:rate=25 -f lavfi -i sine=frequency=440 -t 180 \
  -c:v libx264 -preset ultrafast -b:v 800k -pix_fmt yuv420p -g 50 -c:a aac -movflags +faststart dist/filme.mp4
ffmpeg -v error -y -i dist/filme.mp4 -c copy dist/canal.ts
