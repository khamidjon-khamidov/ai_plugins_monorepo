#!/usr/bin/env bash
# Capture Raqamli Dokon Client & Admin Mini App screens into ~/.design-board/raqamli-dokon/
# as real live Shadow DOM vector frames + Figma Dev Mode layer trees (zero PNGs!).
#
# Usage:
#   capture-rd.sh [--all] [--screen <id> ...] [--section <slug>] [--section-title <title>]
#                 [--repo <rd-monorepo-dir>] [--out <out-dir>]
#
# Safety guarantees:
#   - Never touches :8080 / :5173 / :5174 or any Postgres database.
#   - Uses isolated fixture API (:5720) and isolated Vite copies (:5721 client, :5722 admin).
#   - Cleans up all background processes and temp dirs on EXIT/INT/TERM.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCREENS_FILE="$SCRIPT_DIR/screens-rd.json"
MOCK_API_SCRIPT="$SCRIPT_DIR/rd-mock-api.mjs"
CDP_SCRIPT="$SCRIPT_DIR/capture-rd-cdp.mjs"

RD_ROOT="${RD_ROOT:-$HOME/IdeaProjects/rd_monorepo}"
OUT_DIR="${DESIGN_BOARD_DIR:-$HOME/.design-board/raqamli-dokon}"

BOARD_API_PORT=5740
BOARD_CLIENT_PORT=5741
BOARD_ADMIN_PORT=5742

CAPTURE_ALL=false
TARGET_SCREENS=()
SECTION_ID=""
SECTION_TITLE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --all)
      CAPTURE_ALL=true
      shift
      ;;
    --screen)
      if [[ $# -lt 2 ]]; then
        echo "Error: --screen requires an id" >&2
        exit 1
      fi
      TARGET_SCREENS+=("$2")
      shift 2
      ;;
    --section)
      SECTION_ID="$2"
      shift 2
      ;;
    --section-title)
      SECTION_TITLE="$2"
      shift 2
      ;;
    --repo)
      RD_ROOT="$2"
      shift 2
      ;;
    --out)
      OUT_DIR="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--all] [--screen <id> ...] [--section <slug>] [--section-title <title>] [--repo <rd-monorepo-dir>] [--out <out-dir>]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ${#TARGET_SCREENS[@]} -eq 0 ]]; then
  CAPTURE_ALL=true
fi

CLIENT_DIR="$RD_ROOT/front/client"
ADMIN_DIR="$RD_ROOT/front/admin"

if [[ ! -d "$CLIENT_DIR" || ! -d "$ADMIN_DIR" ]]; then
  echo "Error: Raqamli Dokon frontends not found at $RD_ROOT/front/{client,admin}" >&2
  exit 1
fi

NEED_CLIENT=false
NEED_ADMIN=false
if [[ "$CAPTURE_ALL" == true ]]; then
  NEED_CLIENT=true
  NEED_ADMIN=true
else
  for sid in "${TARGET_SCREENS[@]}"; do
    app="$(node -e "
      const cfg = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
      const found = cfg.screens.find(s => s.id === process.argv[2]);
      if (!found) process.exit(2);
      console.log(found.app);
    " "$SCREENS_FILE" "$sid" 2>/dev/null || true)"
    if [[ -z "$app" ]]; then
      echo "Error: Unknown screen id '$sid'. Check $SCREENS_FILE." >&2
      exit 1
    fi
    [[ "$app" == "client" ]] && NEED_CLIENT=true
    [[ "$app" == "admin" ]] && NEED_ADMIN=true
  done
fi

TMP_ROOT="$(mktemp -d /tmp/rd-design-board.XXXXXX)"
LOG_DIR="$TMP_ROOT/logs"
mkdir -p "$LOG_DIR"

STARTED_PIDS=()

kill_tree() {
  local pid="$1"
  kill -TERM "-$pid" 2>/dev/null || true
  pkill -TERM -P "$pid" 2>/dev/null || true
  kill -TERM "$pid" 2>/dev/null || true
  sleep 0.3
  kill -KILL "-$pid" 2>/dev/null || true
  kill -KILL "$pid" 2>/dev/null || true
}

cleanup() {
  local exit_code=$?
  echo "[rd-design-board] Cleaning up isolated capture stack..."
  for pid in "${STARTED_PIDS[@]:-}"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill_tree "$pid"
    fi
  done
  rm -rf "$TMP_ROOT"
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

is_port_listening() {
  lsof -iTCP:"$1" -sTCP:LISTEN -P >/dev/null 2>&1
}

for p in "$BOARD_API_PORT" "$BOARD_CLIENT_PORT" "$BOARD_ADMIN_PORT"; do
  if is_port_listening "$p"; then
    echo "Error: Port $p is already in use. Refusing to collide." >&2
    exit 1
  fi
done

start_bg() {
  local name="$1" dir="$2" logfile="$3"
  shift 3
  set -m
  ( cd "$dir" && exec "$@" ) </dev/null >"$logfile" 2>&1 &
  local pid=$!
  set +m
  STARTED_PIDS+=("$pid")
  echo "[rd-design-board] Started $name (pid $pid)"
}

wait_for_http() {
  local label="$1" url="$2" timeout="$3" logfile="$4"
  local waited=0
  while [[ "$waited" -lt "$timeout" ]]; do
    if curl -sS -o /dev/null --max-time 2 "$url" 2>/dev/null; then
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
  done
  echo "Error: $label ($url) did not become ready within ${timeout}s." >&2
  tail -n 40 "$logfile" >&2 || true
  return 1
}

prepare_front_copy() {
  local src_dir="$1" dest_dir="$2"
  mkdir -p "$dest_dir"
  for item in "$src_dir"/* "$src_dir"/.[!.]*; do
    [[ -e "$item" ]] || continue
    local base
    base="$(basename "$item")"
    case "$base" in
      node_modules)
        ln -s "$item" "$dest_dir/$base"
        ;;
      .env.local|.env.*.local|dist|.vite)
        ;;
      *)
        cp -R "$item" "$dest_dir/$base"
        ;;
    esac
  done
  printf 'VITE_BASE_URL=http://127.0.0.1:%s\nVITE_CUSTOMER_BOT_USERNAME=RaqamliDokonBot\nVITE_SELLER_BOT_USERNAME=RaqamliDokonSotuvchiBot\nVITE_SELLER_MINI_APP=RaqamliDokonSotuvchiBot/Admin\nVITE_CUSTOMER_MINI_APP=RaqamliDokonBot/Katalog\nVITE_MOCK_USER_ID=1\n' \
    "$BOARD_API_PORT" > "$dest_dir/.env.local"
}

SCREEN_ARGS=()
if [[ "$CAPTURE_ALL" == false ]]; then
  for sid in "${TARGET_SCREENS[@]}"; do
    SCREEN_ARGS+=(--screen "$sid")
  done
fi

SECTION_ARGS=()
if [[ -n "$SECTION_ID" ]]; then
  SECTION_ARGS+=(--section "$SECTION_ID")
fi
if [[ -n "$SECTION_TITLE" ]]; then
  SECTION_ARGS+=(--section-title "$SECTION_TITLE")
fi

# 1. Start isolated mock API server
start_bg mock_api "$SCRIPT_DIR" "$LOG_DIR/mock_api.log" \
  node "$MOCK_API_SCRIPT" --port "$BOARD_API_PORT"
wait_for_http "mock_api" "http://127.0.0.1:${BOARD_API_PORT}/__health" 15 "$LOG_DIR/mock_api.log"

# 2. Capture Client screens
if [[ "$NEED_CLIENT" == true ]]; then
  CLIENT_COPY="$TMP_ROOT/client"
  prepare_front_copy "$CLIENT_DIR" "$CLIENT_COPY"

  start_bg client_front "$CLIENT_COPY" "$LOG_DIR/client.log" \
    env VITE_SKIP_MKCERT=true VITE_BASE_URL="http://127.0.0.1:${BOARD_API_PORT}" \
    "$CLIENT_COPY/node_modules/.bin/vite" --port "$BOARD_CLIENT_PORT" --strictPort --host 127.0.0.1
  wait_for_http "client_front" "http://127.0.0.1:${BOARD_CLIENT_PORT}/" 30 "$LOG_DIR/client.log"

  echo "[rd-design-board] Capturing Client screens..."
  node "$CDP_SCRIPT" \
    --screens-file "$SCREENS_FILE" \
    --out-dir "$OUT_DIR" \
    --app client \
    --base-url "http://127.0.0.1:${BOARD_CLIENT_PORT}" \
    --api-url "http://127.0.0.1:${BOARD_API_PORT}" \
    ${SECTION_ARGS[@]+"${SECTION_ARGS[@]}"} \
    ${SCREEN_ARGS[@]+"${SCREEN_ARGS[@]}"}
fi

# 3. Capture Admin screens
if [[ "$NEED_ADMIN" == true ]]; then
  ADMIN_COPY="$TMP_ROOT/admin"
  prepare_front_copy "$ADMIN_DIR" "$ADMIN_COPY"

  # Strip mkcert if Vite config uses it so plain http://127.0.0.1 works cleanly
  start_bg admin_front "$ADMIN_COPY" "$LOG_DIR/admin.log" \
    env VITE_SKIP_MKCERT=true VITE_BASE_URL="http://127.0.0.1:${BOARD_API_PORT}" \
    "$ADMIN_COPY/node_modules/.bin/vite" --port "$BOARD_ADMIN_PORT" --strictPort --host 127.0.0.1
  wait_for_http "admin_front" "http://127.0.0.1:${BOARD_ADMIN_PORT}/" 30 "$LOG_DIR/admin.log"

  echo "[rd-design-board] Capturing Admin screens..."
  node "$CDP_SCRIPT" \
    --screens-file "$SCREENS_FILE" \
    --out-dir "$OUT_DIR" \
    --app admin \
    --base-url "http://127.0.0.1:${BOARD_ADMIN_PORT}" \
    --api-url "http://127.0.0.1:${BOARD_API_PORT}" \
    ${SECTION_ARGS[@]+"${SECTION_ARGS[@]}"} \
    ${SCREEN_ARGS[@]+"${SCREEN_ARGS[@]}"}
fi

echo "[rd-design-board] Done! Saved to $OUT_DIR/manifest.json"
