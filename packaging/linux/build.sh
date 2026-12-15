#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
ROOT=$(pwd)
OUT="$ROOT/dist/linux"
ARCH=${GOARCH:-$(go env GOARCH)}
VERSION=$(sed -n 's/^var version = "\(v[^"]*\)".*/\1/p' cmd/F_ckCensor/main.go)
VERSION=${VERSION:-dev}
LDVER=""
if [ -n "${FKC_VERSION:-}" ]; then
	VERSION=$FKC_VERSION
	LDVER="-X main.version=$FKC_VERSION"
fi

echo "F_ckCensor $VERSION (linux/$ARCH) → $OUT"

command -v go >/dev/null || { echo "нет Go: установите с https://go.dev/dl"; exit 1; }
command -v pkg-config >/dev/null || { echo "нет pkg-config"; exit 1; }
pkg-config --exists gtk+-3.0 webkit2gtk-4.1 || {
	echo "нужны заголовки GTK3 и WebKit2GTK-4.1 (Ubuntu/Debian: libgtk-3-dev libwebkit2gtk-4.1-dev; Arch: gtk3 webkit2gtk-4.1)"
	exit 1
}

rm -rf "$OUT"
mkdir -p "$OUT"

BIN="$OUT/F_ckCensor-linux-$ARCH"
CGO_ENABLED=1 GOOS=linux GOARCH="$ARCH" \
	go build -trimpath -ldflags "-s -w $LDVER" -o "$BIN" ./cmd/F_ckCensor

# Архив для ручной установки: бинарник, .desktop и иконка 256×256 PNG (извлекается из .ico)
STAGE="$OUT/F_ckCensor-$VERSION-linux-$ARCH"
mkdir -p "$STAGE"
cp "$BIN" "$STAGE/F_ckCensor"
chmod 755 "$STAGE/F_ckCensor"

python3 - "$ROOT/assets/icon_black.ico" "$STAGE/F_ckCensor.png" <<'PY'
import struct, sys
data = open(sys.argv[1], "rb").read()
_, _, count = struct.unpack_from("<HHH", data, 0)
best = b""
best_w = 0
for i in range(count):
    w, _, _, _, _, _, size, off = struct.unpack_from("<BBBBHHII", data, 6 + i * 16)
    w = w or 256
    frame = data[off : off + size]
    if frame.startswith(b"\x89PNG\r\n\x1a\n") and w >= best_w:
        best, best_w = frame, w
if not best:
    raise SystemExit("PNG frame not found in icon")
open(sys.argv[2], "wb").write(best)
PY

cat > "$STAGE/F_ckCensor.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=F_ckCensor
Comment=Обход цензуры Яндекс Музыки
Exec=F_ckCensor
Icon=F_ckCensor
Terminal=false
Categories=AudioVideo;Audio;Utility;
StartupWMClass=f_ckcensor
DESKTOP

TAR="$OUT/F_ckCensor-$VERSION-linux-$ARCH.tar.gz"
tar -C "$OUT" -czf "$TAR" "$(basename "$STAGE")"
rm -rf "$STAGE"

echo
echo "готово:"
echo "  архив: $TAR"
echo "  бинарник (и для автообновления): $BIN"
