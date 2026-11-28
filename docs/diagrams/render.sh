#!/usr/bin/env sh
# Re-render images/flow.png from flow.html with headless Chrome (a throwaway profile; your own profile is not used).
cd "$(dirname "$0")/../.." || exit 1
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
TMP="$(mktemp -d)"
"$CHROME" --headless=new --user-data-dir="$(cygpath -w "$TMP" 2>/dev/null || echo "$TMP")" --no-first-run --disable-gpu --hide-scrollbars \
  --virtual-time-budget=8000 --window-size=2000,1330 \
  --screenshot="$(cygpath -w "$PWD/images/flow.png" 2>/dev/null || echo "$PWD/images/flow.png")" \
  "file:///$(cygpath -m "$PWD/docs/diagrams/flow.html" 2>/dev/null || echo "$PWD/docs/diagrams/flow.html")"
rm -rf "$TMP"
