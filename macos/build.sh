#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist/macos
xcrun swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos13.0" macos/Sources/Camera/*.swift -o dist/macos/GestureControlsCamera
