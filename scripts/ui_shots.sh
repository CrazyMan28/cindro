#!/usr/bin/env bash
# M4 design QA: screenshot the prototype (the binding simulation) and the real
# desktop app at the same 1280x800 size, side by side in OUT_DIR.
#   scripts/ui_shots.sh [OUT_DIR] [desktop pages, e.g. "0 1 23"]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-/tmp/cindro-ui-shots}"; PAGES="${2:-0}"
BIN="${CINDRO_SIDEBAR:-$ROOT/build/desktop/cindro-sidebar}"
mkdir -p "$OUT"
echo '{"screens":[{"name":"shot","x":0,"y":0,"width":1920,"height":1200,"logicalDpi":96}]}' > "$OUT/screen.json"
# prototype views (Laptop / Phone / Setup), after skipping the boot animation
node - "$ROOT/docs/redesign/prototype/index.html" "$OUT" <<'JS'
const { chromium } = require('playwright');
const [,, page, out] = process.argv;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  await p.goto('file://' + page); await p.waitForTimeout(800); await p.keyboard.press('Space'); await p.waitForTimeout(1200);
  for (const v of ['Laptop', 'Phone', 'Setup']) {
    await p.getByText(v, { exact: true }).first().click(); await p.waitForTimeout(1500);
    await p.screenshot({ path: `${out}/proto-${v.toLowerCase()}.png` });
  }
  await b.close();
})();
JS
for pg in $PAGES; do
  QT_QPA_PLATFORM="offscreen:configfile=$OUT/screen.json" timeout 20 "$BIN" --demo --page "$pg" --shot "$OUT/desktop-$pg.png" 2>&1 | grep -E 'shot saved|qml:' || true
done
echo "shots in $OUT"
