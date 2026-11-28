#!/usr/bin/env sh
# Re-capture the README screenshots of the side panel from the mock preview.
#   1. npm run dev -w packages/extension      (serves http://localhost:5180, dev-only Chrome mock)
#   2. sh packages/extension/scripts/screenshots.sh
# Uses headless Chrome with a throwaway profile (your own profile is never used). Writes images/panel-*.png.
cd "$(dirname "$0")/../../.." || exit 1
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
BASE="http://localhost:5180/sidepanel.html?mock=1"
TMP="$(mktemp -d)"
win() { cygpath -w "$1" 2>/dev/null || echo "$1"; }

shot() { # name query virtual-time-ms height
  "$CHROME" --headless=new --user-data-dir="$(win "$TMP")" --no-first-run --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=2 --virtual-time-budget="$3" --window-size="500,$4" \
    --screenshot="$(win "$PWD/images/panel-$1.png")" "$BASE$2" >/dev/null 2>&1
  echo "images/panel-$1.png"
}

shot reconnecting "&hold=reconnect"            2500  820
shot pair         "&pair=1"                    1500  820
shot access       ""                           3000 1300
shot waiting      "&read=waiting"              3500  760
shot reading      "&read=reading"              3500  760
shot receipt      "&tab=receipt&open=k1"       7000  960
shot secrets      "&tab=secrets"               3000  760
shot status       "&tab=status"                3000  800
rm -rf "$TMP"
