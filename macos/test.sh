#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p .tmp
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macos13.0" macos/Sources/Camera/{Capture,Speech,Wire,Pairing,Server,Aim,Desktop,Overlay}.swift macos/Tests/CameraTests/main.swift -o .tmp/CameraTests
.tmp/CameraTests
