#!/usr/bin/env bash
# Syncs captured screenshots from ~/.kashfiyotchim-board/ into ui_ux/pages/board-data/
# and rebuilds the zero-login static GitHub Pages bundle.
#
# Usage:
#   ui_ux/scripts/publish-pages.sh [--src <board-dir>] [--capture]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UI_UX_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC_DIR="${DESIGN_BOARD_DIR:-$HOME/.kashfiyotchim-board}"
RUN_CAPTURE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --src) SRC_DIR="$2"; shift 2 ;;
    --capture) RUN_CAPTURE=true; shift ;;
    -h|--help)
      echo "Usage: $0 [--src <board-dir>] [--capture]"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ "$RUN_CAPTURE" == true ]]; then
  bash "$SCRIPT_DIR/capture.sh" --all --out "$SRC_DIR"
fi

if [[ ! -f "$SRC_DIR/manifest.json" ]]; then
  echo "Error: $SRC_DIR/manifest.json not found. Run capture.sh --all first." >&2
  exit 1
fi

echo "[publish-pages] Building static UI bundle..."
(cd "$UI_UX_DIR" && npm run build)

DEST_DATA="$UI_UX_DIR/pages/board-data"
rm -rf "$DEST_DATA"
mkdir -p "$DEST_DATA/current" "$DEST_DATA/previous"

# Sanitize local absolute outputDir before publishing publicly
node -e '
  const fs = require("fs");
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  delete m.outputDir;
  fs.writeFileSync(process.argv[2], JSON.stringify(m, null, 2) + "\n", "utf8");
' "$SRC_DIR/manifest.json" "$DEST_DATA/manifest.json"

if [[ -d "$SRC_DIR/current" ]]; then
  cp -R "$SRC_DIR/current/"*.png "$DEST_DATA/current/" 2>/dev/null || true
fi
if [[ -d "$SRC_DIR/previous" ]]; then
  cp -R "$SRC_DIR/previous/"*.png "$DEST_DATA/previous/" 2>/dev/null || true
fi

CURRENT_COUNT="$(ls -1 "$DEST_DATA/current/"*.png 2>/dev/null | wc -l | tr -d ' ')"
PREV_COUNT="$(ls -1 "$DEST_DATA/previous/"*.png 2>/dev/null | wc -l | tr -d ' ')"
echo "[publish-pages] Synced $CURRENT_COUNT current PNGs and $PREV_COUNT previous PNGs into $DEST_DATA"
