#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="${VERSION:-$(bun -p "require('./package.json').version")}"
OUT_DIR="$ROOT/build/universal"
BINARY="$ROOT/bin/typst-wysiwyg"

bun install
bun test
go test ./...
bun run build

mkdir -p "$OUT_DIR" "$ROOT/bin"
for arch in arm64 amd64; do
  GOOS=darwin GOARCH="$arch" CGO_ENABLED=0 go build \
    -tags embed \
    -trimpath \
    -ldflags "-s -w -X main.version=$VERSION" \
    -o "$OUT_DIR/typst-wysiwyg-$arch" . &
done
wait

lipo -create \
  "$OUT_DIR/typst-wysiwyg-arm64" \
  "$OUT_DIR/typst-wysiwyg-amd64" \
  -output "$BINARY"

chmod 755 "$BINARY"
printf 'Built %s (%s)\n' "$BINARY" "$VERSION"
file "$BINARY"
lipo "$BINARY" -verify_arch arm64 x86_64
