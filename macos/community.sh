#!/bin/bash
# Первая установка помощника для Community без Node.js и импорта манифеста.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ "$(uname -m)" == arm64 ]] || { echo "Нужен Mac с Apple Silicon."; exit 1; }
xcrun --find swiftc >/dev/null
bash macos/build.sh
bash macos/stage.sh
folder="$HOME/Library/Application Support/Gesture Controls"
key="$folder/installation.key"
if [[ ! -e "$key" ]]; then
  tmp=$(mktemp "$folder/new.XXXXXXXX")
  trap 'rm -f -- "$tmp"' EXIT
  /usr/bin/openssl rand 32 > "$tmp"
  [[ $(stat -f %z "$tmp") == 32 ]]
  ln "$tmp" "$key"
fi
[[ -f "$key" && ! -L "$key" && $(stat -f %z "$key") == 32 ]] || { echo 'Не удалось проверить ключ установки.'; exit 1; }
chmod 600 "$key"
bash macos/install.sh
echo 'В Gesture Controls нажми «Выбрать файл». В окне выбора нажми ⇧⌘G и вставь путь ниже.'
echo '~/Library/Application Support/Gesture Controls/installation.key'
echo 'Оставь файл на этом Mac. Никому его не отправляй.'
