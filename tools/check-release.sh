#!/usr/bin/env bash
# Decides whether this commit carries an Android version that has not been published yet.
# Needs GH_TOKEN and GITHUB_REPOSITORY; writes "version" and "publish" to GITHUB_OUTPUT
# and the release notes to dist/novidades.txt.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/.*versionName = "\(.*\)".*/\1/p' app/build.gradle.kts)
[[ "$version" =~ ^[0-9]+(\.[0-9]+)+$ ]] || { echo "::error::Versão inválida: '$version'."; exit 1; }
if [ "${GITHUB_REF_TYPE:-}" = tag ] && [ "$GITHUB_REF_NAME" != "v$version" ]; then
  echo "::error::A etiqueta $GITHUB_REF_NAME não corresponde à versão $version."; exit 1
fi

latest=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name)
latest=${latest#v}
publish=false
if [ "$version" = "$latest" ]; then
  echo "A versão $version já está publicada."
elif [ "$(printf '%s\n' "$version" "$latest" | sort -V | tail -1)" = "$version" ]; then
  publish=true
  echo "Versão nova: $latest -> $version."
else
  echo "::error::A versão $version é anterior à publicada ($latest)."; exit 1
fi
if [ "$publish" = true ]; then
  # The app shows this text to users in its update notice.
  mkdir -p dist
  tr -d '\r' < NOVIDADES.md | awk -v heading="## $version" '
    /^## / { found = ($0 == heading); next }
    found && (NF || started) { started = 1; print }' > dist/novidades.txt
  grep -q '[^[:space:]]' dist/novidades.txt || {
    echo "::error::Falta escrever as novidades da versão $version em NOVIDADES.md."; exit 1; }
fi
printf 'version=%s\npublish=%s\n' "$version" "$publish" >> "$GITHUB_OUTPUT"
