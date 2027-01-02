#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .tmp
stage="$PWD/.tmp/Gesture Controls Camera.app"
mkdir -p "$stage/Contents/MacOS"
cp macos/Info.plist "$stage/Contents/Info.plist"
cp dist/macos/GestureControlsCamera "$stage/Contents/MacOS/GestureControlsCamera"
mkdir -p "$stage/Contents/Resources"
cp docs/assets/plugin-icon.png assets/gestures/*.png "$stage/Contents/Resources/"
bash macos/sign.sh "$stage"
