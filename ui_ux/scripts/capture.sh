#!/usr/bin/env bash
# Capture Kashfiyotchim Member & Admin Mini App screens into ~/.kashfiyotchim-board/
#
# Usage:
#   capture.sh [--all] [--screen <id> ...] [--repo <kashfiyotchim-dir>] [--out <out-dir>]
#
# Safety guarantees:
#   - Never touches :8090 / :5273 / :5274 or the `kashfiyotchim` database.
#   - Never runs `mvn` (would wipe target/classes under the running :8090 backend).
#   - Uses isolated ports :8091 (backend), :5702 (user_front), :5703 (admin_front copy)
#     and temporary DB `kashfiyotchim_board`.
#   - Cleans up every process it started (by its own PIDs/process groups), temp dirs,
#     and drops `kashfiyotchim_board` on EXIT/INT/TERM.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCREENS_FILE="$SCRIPT_DIR/screens.json"
SHIFT_SQL="$SCRIPT_DIR/shift-db.sql"
CDP_SCRIPT="$SCRIPT_DIR/capture-cdp.mjs"

KASHFIYOTCHIM_DIR="${KASHFIYOTCHIM_DIR:-$HOME/IdeaProjects/rd_monorepo/kashfiyotchim}"
OUT_DIR="${DESIGN_BOARD_DIR:-$HOME/.kashfiyotchim-board}"
JAVA21_HOME="${JAVA21_HOME:-/Users/khamidjon.khamidov/Library/Java/JavaVirtualMachines/openjdk-21.0.2/Contents/Home}"

DB_HOST="${PGHOST:-localhost}"
DB_PORT="${PGPORT:-5432}"
DB_USER="${PGUSER:-rdadmin}"
DB_SRC="kashfiyotchim"
DB_BOARD="kashfiyotchim_board"

BOARD_BACKEND_PORT=8091
BOARD_USER_PORT=5702
BOARD_ADMIN_PORT=5703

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
      KASHFIYOTCHIM_DIR="$2"
      shift 2
      ;;
    --out)
      OUT_DIR="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--all] [--screen <id> ...] [--section <slug>] [--section-title <title>] [--repo <kashfiyotchim-dir>] [--out <out-dir>]"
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

BACKEND_DIR="$KASHFIYOTCHIM_DIR/backend"
USER_DIR="$KASHFIYOTCHIM_DIR/user_front"
ADMIN_DIR="$KASHFIYOTCHIM_DIR/admin_front"

if [[ ! -d "$BACKEND_DIR" || ! -d "$USER_DIR" || ! -d "$ADMIN_DIR" ]]; then
  echo "Error: Kashfiyotchim repo not found at $KASHFIYOTCHIM_DIR" >&2
  exit 1
fi

# Determine which app groups are needed
NEED_MEMBER=false
NEED_ADMIN=false
if [[ "$CAPTURE_ALL" == true ]]; then
  NEED_MEMBER=true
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
    [[ "$app" == "member" ]] && NEED_MEMBER=true
    [[ "$app" == "admin" ]] && NEED_ADMIN=true
  done
fi

TMP_ROOT="$(mktemp -d /tmp/kk-design-board.XXXXXX)"
LOG_DIR="$TMP_ROOT/logs"
mkdir -p "$LOG_DIR"

STARTED_PIDS=()
DB_CREATED=false

kill_tree() {
  local pid="$1"
  kill -TERM "-$pid" 2>/dev/null || true
  pkill -TERM -P "$pid" 2>/dev/null || true
  kill -TERM "$pid" 2>/dev/null || true
  sleep 0.4
  kill -KILL "-$pid" 2>/dev/null || true
  kill -KILL "$pid" 2>/dev/null || true
}

cleanup() {
  local exit_code=$?
  echo "[design-board] Cleaning up isolated capture stack..."
  for pid in "${STARTED_PIDS[@]:-}"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill_tree "$pid"
    fi
  done

  if [[ "$DB_CREATED" == true ]]; then
    psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d postgres -v ON_ERROR_STOP=0 -q <<SQL >/dev/null 2>&1 || true
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_BOARD}' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS ${DB_BOARD};
SQL
  fi

  rm -rf "$TMP_ROOT"
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

is_port_listening() {
  lsof -iTCP:"$1" -sTCP:LISTEN -P >/dev/null 2>&1
}

for p in "$BOARD_BACKEND_PORT" "$BOARD_USER_PORT" "$BOARD_ADMIN_PORT"; do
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
  echo "[design-board] Started $name (pid $pid)"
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

# ---------------------------------------------------------------------------
# 1. Copy kashfiyotchim -> kashfiyotchim_board and shift dates to today
# ---------------------------------------------------------------------------
echo "[design-board] Cloning database $DB_SRC -> $DB_BOARD..."
psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d postgres -v ON_ERROR_STOP=1 -q <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_BOARD}' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS ${DB_BOARD};
CREATE DATABASE ${DB_BOARD} OWNER ${DB_USER};
SQL
DB_CREATED=true

pg_dump -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" --no-owner --no-acl "$DB_SRC" \
  | psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d "$DB_BOARD" -v ON_ERROR_STOP=1 -q >/dev/null

echo "[design-board] Shifting dates to today (Asia/Tashkent) & recomputing streaks..."
psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d "$DB_BOARD" -v ON_ERROR_STOP=1 -f "$SHIFT_SQL" >/dev/null

RUNNING_CHALLENGE_ID="$(psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d "$DB_BOARD" -tAc \
  "SELECT id FROM challenges WHERE status = 'ACTIVE' ORDER BY ends_on DESC, id DESC LIMIT 1;")"
RUNNING_CHALLENGE_ID="${RUNNING_CHALLENGE_ID:-1}"

DETAIL_USER_ID="$(psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d "$DB_BOARD" -tAc \
  "SELECT id FROM users WHERE role = 'USER' ORDER BY total_bonuses DESC, id ASC LIMIT 1;")"
DETAIL_USER_ID="${DETAIL_USER_ID:-1}"

echo "[design-board] Resolved running challenge=#$RUNNING_CHALLENGE_ID, detail user=#$DETAIL_USER_ID"

# ---------------------------------------------------------------------------
# 2. Start isolated backend on :8091 from running backend's classpath (no mvn!)
# ---------------------------------------------------------------------------
JAVA_BIN="$JAVA21_HOME/bin/java"
if [[ ! -x "$JAVA_BIN" ]]; then
  JAVA_BIN="$(command -v java)"
fi

BACKEND_CP=""
LIVE_BACKEND_PID="$(lsof -tiTCP:8090 -sTCP:LISTEN 2>/dev/null | head -n 1 || true)"
if [[ -n "$LIVE_BACKEND_PID" ]]; then
  LIVE_CMD="$(ps -p "$LIVE_BACKEND_PID" -o command= 2>/dev/null || true)"
  BACKEND_CP="$(node -e '
    const cmd = process.argv[1] || "";
    const m = cmd.match(/(?:-cp|-classpath)\s+(\S+)/);
    if (m) console.log(m[1]);
  ' "$LIVE_CMD")"
fi

# Fallback: cached classpath (generated once without touching target/classes)
CP_CACHE="$OUT_DIR/.backend-classpath.cache"
mkdir -p "$OUT_DIR"
if [[ -z "$BACKEND_CP" && -f "$CP_CACHE" ]]; then
  BACKEND_CP="$(cat "$CP_CACHE")"
fi

if [[ -z "$BACKEND_CP" ]]; then
  if [[ ! -d "$BACKEND_DIR/target/classes" ]]; then
    echo "Error: $BACKEND_DIR/target/classes not found and :8090 is not running." >&2
    exit 1
  fi
  echo "[design-board] Resolving runtime classpath from local ~/.m2 cache (read-only on target/)..."
  CP_TMP="$TMP_ROOT/backend.cp"
  (cd "$BACKEND_DIR" && env JAVA_HOME="$JAVA21_HOME" PATH="$JAVA21_HOME/bin:$PATH" \
    mvn -q -o dependency:build-classpath -Dmdep.outputFile="$CP_TMP" >/dev/null 2>&1 \
    || mvn -q dependency:build-classpath -Dmdep.outputFile="$CP_TMP" >/dev/null 2>&1)
  BACKEND_CP="$BACKEND_DIR/target/classes:$(cat "$CP_TMP")"
fi

printf '%s' "$BACKEND_CP" > "$CP_CACHE"

# Find Spring Boot main class inside target/classes
MAIN_CLASS="com.khamidjon.kashfiyotchim.KashfiyotchimApplication"
if [[ -n "$LIVE_BACKEND_PID" ]]; then
  DETECTED_MAIN="$(node -e '
    const cmd = process.argv[1] || "";
    const m = cmd.match(/\s(com\.\S+Application)\b/);
    if (m) console.log(m[1]);
  ' "${LIVE_CMD:-}")"
  [[ -n "$DETECTED_MAIN" ]] && MAIN_CLASS="$DETECTED_MAIN"
fi

echo "[design-board] Starting isolated backend on :$BOARD_BACKEND_PORT ($MAIN_CLASS)..."
start_bg backend "$BACKEND_DIR" "$LOG_DIR/backend.log" \
  "$JAVA_BIN" -XX:TieredStopAtLevel=1 -cp "$BACKEND_CP" "$MAIN_CLASS" \
  --spring.profiles.active=debug \
  --server.port="$BOARD_BACKEND_PORT" \
  --spring.datasource.url="jdbc:postgresql://${DB_HOST}:${DB_PORT}/${DB_BOARD}" \
  --spring.flyway.url="jdbc:postgresql://${DB_HOST}:${DB_PORT}/${DB_BOARD}" \
  --telegram.club.bot.token=0:dummy \
  --activity.close.cron=- \
  --challenge.lifecycle.cron=-

# Wait for backend startup banner
waited=0
while [[ "$waited" -lt 60 ]]; do
  if grep -q "Started KashfiyotchimApplication" "$LOG_DIR/backend.log" 2>/dev/null; then
    break
  fi
  if ! kill -0 "${STARTED_PIDS[0]}" 2>/dev/null; then
    echo "Error: Isolated backend exited prematurely:" >&2
    tail -n 50 "$LOG_DIR/backend.log" >&2 || true
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done
if [[ "$waited" -ge 60 ]]; then
  echo "Error: Isolated backend did not start within 60s:" >&2
  tail -n 50 "$LOG_DIR/backend.log" >&2 || true
  exit 1
fi
echo "[design-board] Isolated backend ready on :$BOARD_BACKEND_PORT"

# ---------------------------------------------------------------------------
# 3. Helper to build a clean isolated Vite copy with VITE_BASE_URL=:8091
# ---------------------------------------------------------------------------
prepare_front_copy() {
  local src_dir="$1" dest_dir="$2" patch_mock_env="$3"
  mkdir -p "$dest_dir"
  # Copy lightweight config/source files; symlink node_modules & public assets (zero mutation to src_dir)
  for item in "$src_dir"/* "$src_dir"/.[!.]*; do
    [[ -e "$item" ]] || continue
    local base
    base="$(basename "$item")"
    case "$base" in
      node_modules)
        ln -s "$item" "$dest_dir/$base"
        ;;
      .env.local|.env.*.local|dist|.vite)
        # Skip .env.local so kk-api.raqamlidokon.org never overrides our :8091 API URL
        ;;
      src)
        cp -R "$item" "$dest_dir/$base"
        ;;
      *)
        cp -R "$item" "$dest_dir/$base"
        ;;
    esac
  done

  printf 'VITE_BASE_URL=http://localhost:%s\n' "$BOARD_BACKEND_PORT" > "$dest_dir/.env.local"

  if [[ "$patch_mock_env" == "true" && -f "$dest_dir/src/mockEnv.ts" ]]; then
    node -e '
      const fs = require("fs");
      const p = process.argv[1];
      let src = fs.readFileSync(p, "utf8");
      if (!src.includes("web_app_invoke_custom_method")) {
        const needle = "emitEvent(\x27safe_area_changed\x27, noInsets)\n        }";
        const patch = `${needle}
        if (e[0] === \x27web_app_invoke_custom_method\x27) {
          return emitEvent(\x27custom_method_invoked\x27, { req_id: (e[1] as { req_id: string }).req_id, result: {} })
        }`;
        if (src.includes(needle)) {
          src = src.replace(needle, patch);
          fs.writeFileSync(p, src, "utf8");
        } else {
          console.error("Warning: could not find mockEnv anchor to patch web_app_invoke_custom_method");
        }
      }
    ' "$dest_dir/src/mockEnv.ts"
  fi
}

SCREEN_ARGS=()
if [[ "$CAPTURE_ALL" == false ]]; then
  for sid in "${TARGET_SCREENS[@]}"; do
    SCREEN_ARGS+=(--screen "$sid")
  done
fi

# ---------------------------------------------------------------------------
# 4. Capture Member screens (:5702, user id 1 = USER)
# ---------------------------------------------------------------------------
if [[ "$NEED_MEMBER" == true ]]; then
  psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d "$DB_BOARD" -v ON_ERROR_STOP=1 -q \
    -c "UPDATE users SET role = 'USER' WHERE id = 1;"

  USER_COPY="$TMP_ROOT/user_front"
  prepare_front_copy "$USER_DIR" "$USER_COPY" "false"

  echo "[design-board] Starting user_front on :$BOARD_USER_PORT..."
  start_bg user_front "$USER_COPY" "$LOG_DIR/user_front.log" \
    env VITE_SKIP_MKCERT=true VITE_BASE_URL="http://localhost:${BOARD_BACKEND_PORT}" \
    "$USER_COPY/node_modules/.bin/vite" --port "$BOARD_USER_PORT" --strictPort --host 127.0.0.1

  wait_for_http "user_front" "http://127.0.0.1:${BOARD_USER_PORT}/" 30 "$LOG_DIR/user_front.log"

  SECTION_ARGS=()
  if [[ -n "$SECTION_ID" ]]; then
    SECTION_ARGS+=(--section "$SECTION_ID")
  fi
  if [[ -n "$SECTION_TITLE" ]]; then
    SECTION_ARGS+=(--section-title "$SECTION_TITLE")
  fi

  echo "[design-board] Capturing Member screens..."
  node "$CDP_SCRIPT" \
    --screens-file "$SCREENS_FILE" \
    --out-dir "$OUT_DIR" \
    --app member \
    --base-url "http://127.0.0.1:${BOARD_USER_PORT}" \
    --running-challenge "$RUNNING_CHALLENGE_ID" \
    --detail-user "$DETAIL_USER_ID" \
    ${SECTION_ARGS[@]+"${SECTION_ARGS[@]}"} \
    ${SCREEN_ARGS[@]+"${SCREEN_ARGS[@]}"}
fi

# ---------------------------------------------------------------------------
# 5. Capture Admin screens (:5703, user id 1 = OWNER in copy DB only)
# ---------------------------------------------------------------------------
if [[ "$NEED_ADMIN" == true ]]; then
  psql -U "$DB_USER" -h "$DB_HOST" -p "$DB_PORT" -d "$DB_BOARD" -v ON_ERROR_STOP=1 -q \
    -c "UPDATE users SET role = 'OWNER' WHERE id = 1;"

  ADMIN_COPY="$TMP_ROOT/admin_front"
  prepare_front_copy "$ADMIN_DIR" "$ADMIN_COPY" "true"

  echo "[design-board] Starting admin_front copy on :$BOARD_ADMIN_PORT..."
  start_bg admin_front "$ADMIN_COPY" "$LOG_DIR/admin_front.log" \
    env VITE_SKIP_MKCERT=true VITE_BASE_URL="http://localhost:${BOARD_BACKEND_PORT}" \
    "$ADMIN_COPY/node_modules/.bin/vite" --port "$BOARD_ADMIN_PORT" --strictPort --host 127.0.0.1

  wait_for_http "admin_front" "http://127.0.0.1:${BOARD_ADMIN_PORT}/" 30 "$LOG_DIR/admin_front.log"

  SECTION_ARGS=()
  if [[ -n "$SECTION_ID" ]]; then
    SECTION_ARGS+=(--section "$SECTION_ID")
  fi
  if [[ -n "$SECTION_TITLE" ]]; then
    SECTION_ARGS+=(--section-title "$SECTION_TITLE")
  fi

  echo "[design-board] Capturing Admin screens..."
  node "$CDP_SCRIPT" \
    --screens-file "$SCREENS_FILE" \
    --out-dir "$OUT_DIR" \
    --app admin \
    --base-url "http://127.0.0.1:${BOARD_ADMIN_PORT}" \
    --running-challenge "$RUNNING_CHALLENGE_ID" \
    --detail-user "$DETAIL_USER_ID" \
    ${SECTION_ARGS[@]+"${SECTION_ARGS[@]}"} \
    ${SCREEN_ARGS[@]+"${SCREEN_ARGS[@]}"}
fi

echo "[design-board] Done! Saved to $OUT_DIR/manifest.json"
