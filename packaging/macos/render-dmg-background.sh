#!/bin/bash
# Снимает фон установщика из dmg-background.py в Chrome без окна.
# Нужен только при смене оформления — готовые PNG лежат в репозитории.
set -euo pipefail

cd "$(dirname "$0")"
CHROME=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
read -r W H < <(sed -n 's/^IMG_W, IMG_H = \([0-9]*\), \([0-9]*\).*/\1 \2/p' dmg-background.py)

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
python3 dmg-background.py > "$TMP/bg.html"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
	--window-size="$W,$H" --virtual-time-budget=2000 \
	--screenshot="$TMP/bg@2x.png" "file://$TMP/bg.html" >/dev/null 2>&1

sips -s dpiWidth 144 -s dpiHeight 144 "$TMP/bg@2x.png" --out dmg-background@2x.png >/dev/null
sips -z "$H" "$W" -s dpiWidth 72 -s dpiHeight 72 "$TMP/bg@2x.png" --out dmg-background.png >/dev/null
echo "готово: dmg-background.png, dmg-background@2x.png"
