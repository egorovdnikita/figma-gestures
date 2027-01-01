#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="$HOME/Applications/Gesture Controls Camera.app"
folder="$HOME/Library/Application Support/Gesture Controls"
stage="$PWD/.tmp/Gesture Controls Camera.app"
mkdir -p "$HOME/Applications" "$folder"
chmod 700 "$folder"
binary="$app/Contents/MacOS/GestureControlsCamera"
own_pid(){
  ps -ax -o pid=,command= | awk -v path="$binary" '{pid=$1;sub(/^ *[0-9]+ +/,"");if ($0 == path || $0 == path " --register") print pid}'
}
stop_owned(){
  for pid in $(own_pid); do kill -TERM "$pid"; done
  for i in {1..40};do if [[ -z "$(own_pid)" ]];then return;fi;sleep .1;done
  echo "Закрой Gesture Controls Camera и повтори установку";exit 1
}
if [[ -e "$app" ]];then
  [[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Contents/Info.plist")" == local.gesturecontrols.camera ]] || exit 2
fi
if [[ "${1:-}" == --unregister || "${1:-}" == --remove ]];then
  stop_owned
  "$binary" --unregister
  [[ "$(cat "$folder/login")" == off ]]
  if [[ "$1" == --remove ]];then
    rm -rf -- "$app"
    rm -f -- "$folder"/{identity.pem,installation.key,service,login,lock} dist/plugin/ui.html
  fi
  exit
fi
codesign --verify --strict "$stage"
if [[ -e "$app" ]];then
  old=$(codesign -dr - "$app" 2>&1|grep '^designated')
  new=$(codesign -dr - "$stage" 2>&1|grep '^designated')
  [[ "$old" == "$new" ]] || { echo 'Подпись обновления отличается';exit 1; }
fi
for pid in $(lsof -nP -t -iTCP:38471 -sTCP:LISTEN || true);do
  if ! own_pid | grep -qx "$pid"; then
    echo "Порт 38471 занят. Процесс оставлен без изменений."
    lsof -nP -iTCP:38471 -sTCP:LISTEN
    exit 1
  fi
done
stop_owned
old=$(mktemp -d "$PWD/.tmp/update.XXXXXX")
if [[ -e "$app" ]]; then mv "$app" "$old/previous";fi
mv "$stage" "$app"
launch(){
  rm -f "$folder/service" "$folder/login"
  # После stop_owned Launch Services ещё может помнить завершённый процесс (−600).
  # При ошибке запуска оставляем проверку готовности и откат установщику.
  open -g -n "$app" --args --register || return 0
  for i in {1..80};do if [[ -f "$folder/service" ]];then break;fi;sleep .15;done
}
launch
for i in {1..8};do
  [[ "$(cat "$folder/service" 2>/dev/null)" == "port busy" ]] || break
  if lsof -nP -iTCP:38471 -sTCP:LISTEN >/dev/null;then break;fi
  sleep 4
  launch
done
if [[ "$(cat "$folder/service" 2>/dev/null)" != ready ]];then
  echo "Помощник не запустился. Проверь порт 38471."
  stop_owned
  mv "$app" "$stage"
  if [[ -d "$old/previous" ]];then mv "$old/previous" "$app";open -g "$app";fi
  exit 1
fi
codesign --verify --strict "$app"
rm -rf -- "$old"
echo "Помощник запущен. Состояние автозапуска: $(cat "$folder/login")"
