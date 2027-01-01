#!/bin/bash
# Локальная подпись без изменения системных настроек доверия.
set -euo pipefail
umask 077
support="$HOME/Library/Application Support/Gesture Controls"
mkdir -p "$support"
chmod 700 "$support"
scratch=$(mktemp -d "$support/sign.XXXXXX")
cleanup(){
  rm -rf -- "$scratch"
}
trap cleanup EXIT
if [[ ! -f "$support/identity.pem" ]]; then
  cat > "$scratch/sign.cnf" <<'CONF'
[req]
prompt = no
distinguished_name = dn
x509_extensions = signing
[dn]
CN = Gesture Controls Camera Local
[signing]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
CONF
  /usr/bin/openssl req -config "$scratch/sign.cnf" -x509 -newkey rsa:3072 -sha256 -nodes -days 3650 -keyout "$scratch/key" -out "$scratch/crt" 2>"$scratch/creation.log"
  cat "$scratch/key" "$scratch/crt" > "$scratch/identity.pem"
  mv "$scratch/identity.pem" "$support/identity.pem"
fi
if [[ ! -x .tmp/rcodesign ]]; then
  file=apple-codesign-0.29.0-aarch64-apple-darwin
  curl -fsSL "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/$file.tar.gz" -o "$scratch/tool.tar.gz"
  echo "d1a532150adaf90048260d76359261aa716abafc45c53c5dc18845029184334a  $scratch/tool.tar.gz" | shasum -a 256 -c -
  tar xzf "$scratch/tool.tar.gz" -C .tmp --strip-components 1 "$file/rcodesign"
fi
.tmp/rcodesign sign --timestamp-url none --pem-file "$support/identity.pem" --code-signature-flags runtime --entitlements-xml-file macos/Camera.entitlements "$1"
codesign --verify --strict "$1"
