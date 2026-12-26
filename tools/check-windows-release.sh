#!/usr/bin/env bash
# Decides whether this commit carries a Windows version that has not been published yet.
# Only main publishes; other branches get a test build. Needs GH_TOKEN, GITHUB_REPOSITORY and
# GITHUB_REF; writes "version" and "publish" to GITHUB_OUTPUT and the notes to dist/novidades.txt.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(jq -r .version desktop/package.json)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::Versão inválida: '$version'."; exit 1; }

# Android and Windows share the releases page; Windows tags are windows-v1.2.3.
latest=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq '.[].tag_name' |
  sed -nE 's/^windows-v([0-9]+\.[0-9]+\.[0-9]+)$/\1/p' | sort -V | tail -1)
[ -n "$latest" ] || { echo "::error::Não encontrei nenhuma versão Windows publicada."; exit 1; }
publish=false
if [ "$version" = "$latest" ]; then
  echo "A versão Windows $version já está publicada."
elif [ "$(printf '%s\n' "$version" "$latest" | sort -V | tail -1)" != "$version" ]; then
  echo "::error::A versão $version é anterior à publicada ($latest)."; exit 1
else
  # The app shows this text to users in its update notice.
  mkdir -p dist
  tr -d '\r' < NOVIDADES-WINDOWS.md | awk -v heading="## $version" '
    /^## / { found = ($0 == heading); next }
    found && (NF || started) { started = 1; print }' > dist/novidades.txt
  grep -q '[^[:space:]]' dist/novidades.txt || {
    echo "::error::Falta escrever as novidades da versão $version em NOVIDADES-WINDOWS.md."; exit 1; }
  if [ "$GITHUB_REF" = refs/heads/main ]; then
    publish=true
    echo "Versão Windows nova: $latest -> $version."
  else
    echo "Versão Windows $version só para teste; é publicada quando chegar a main."
  fi
fi
printf 'version=%s\npublish=%s\n' "$version" "$publish" >> "$GITHUB_OUTPUT"
