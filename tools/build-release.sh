#!/usr/bin/env bash
# Builds the signed release APK into dist/ and refuses anything not signed with the expected key.
set -euo pipefail
cd "$(dirname "$0")/.."

for name in KEYSTORE_BASE64 TUGA_KEYSTORE_PASSWORD TUGA_KEY_ALIAS EXPECTED_CERT; do
  [ -n "${!name:-}" ] || { echo "::error::Falta $name. Executa tools/configurar-assinatura.ps1."; exit 1; }
done
version=$(sed -n 's/.*versionName = "\(.*\)".*/\1/p' app/build.gradle.kts)

export TUGA_KEYSTORE_FILE
TUGA_KEYSTORE_FILE=$(mktemp)
trap 'rm -f "$TUGA_KEYSTORE_FILE"' EXIT
printf %s "$KEYSTORE_BASE64" | base64 -d > "$TUGA_KEYSTORE_FILE"

chmod +x gradlew
# Maven Central sometimes answers 429 to GitHub's shared machines, so try again after a pause.
for attempt in 1 2 3; do
  ./gradlew ${GRADLE_ARGS:-} :app:assembleRelease --no-daemon && break
  [ "$attempt" -lt 3 ] || { echo "::error::A compilação falhou."; exit 1; }
  sleep $((attempt * ${RETRY_SECONDS:-45}))
done

apk=app/build/outputs/apk/release/app-release.apk
apksigner=$(ls "$ANDROID_HOME"/build-tools/*/apksigner | sort -V | tail -1)
actual=$("$apksigner" verify --print-certs "$apk" | sed -n 's/.*certificate SHA-256 digest: //p' | sort -u)
expected=$(printf %s "$EXPECTED_CERT" | tr -d ':[:space:]' | tr 'A-F' 'a-f')
[ "$actual" = "$expected" ] || { echo "::error::APK assinado com a chave errada: $actual"; exit 1; }
mkdir -p dist
cp "$apk" dist/TugaIPTV.apk
echo "TugaIPTV $version assinado com a chave certa."
