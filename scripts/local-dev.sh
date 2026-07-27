#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

mkdir -p "$LOCALNET_DIR"
if curl -fsS --max-time 2 "$APP_URL/health" >/dev/null 2>&1 &&
  [[ ! -f "$LOCALNET_DIR/app.pid" ]]; then
  echo "Port 3000 already serves an application not managed by this project." >&2
  echo "Stop that process before running local-dev.sh." >&2
  exit 1
fi

had_managed_localnet=false
if [[ -f "$LOCALNET_DIR/localnet.pid" ]]; then
  had_managed_localnet=true
fi
if [[ -f "$LOCALNET_DIR/app.pid" || -f "$LOCALNET_DIR/bot.pid" || "$had_managed_localnet" == "true" ]]; then
  echo "Stopping the existing script-managed local environment..."
  "$SCRIPT_DIR/local-dev-stop.sh"
  if ! wait_for_url_down "$APP_URL/health" 60; then
    echo "Existing application did not stop cleanly." >&2
    exit 1
  fi
  if [[ "$had_managed_localnet" == "true" ]] && ! wait_for_url_down "$REST_URL" 60; then
    echo "Existing Localnet did not stop cleanly." >&2
    exit 1
  fi
fi

cleanup() {
  trap - EXIT INT TERM
  stop_pid_file "$LOCALNET_DIR/bot.pid" "local trading Bot" || true
  stop_pid_file "$LOCALNET_DIR/app.pid" "local application" || true
  stop_pid_file "$LOCALNET_DIR/localnet.pid" "Aptos Localnet" || true
}
trap cleanup EXIT INT TERM

install_npm_dependencies() {
  local directory="$1"
  local label="$2"
  local attempts="${APTOS_LOCAL_NPM_INSTALL_ATTEMPTS:-3}"
  local attempt

  for ((attempt = 1; attempt <= attempts; attempt += 1)); do
    if (cd "$directory" && npm ci --prefer-offline --no-audit --no-fund); then
      return 0
    fi
    if [[ "$attempt" == "$attempts" ]]; then
      echo "Failed to install $label dependencies after $attempts attempts." >&2
      return 1
    fi
    echo "Retrying $label dependency installation ($((attempt + 1))/$attempts)..." >&2
    sleep $((attempt * 2))
  done
}

echo "Checking offchain dependencies..."
if ! (cd "$PROJECT_DIR/offchain" && npm ls --depth=0 --silent >/dev/null 2>&1); then
  echo "Installing offchain dependencies from package-lock.json..."
  install_npm_dependencies "$PROJECT_DIR/offchain" "offchain"
fi

echo "Checking frontend dependencies..."
if ! (cd "$PROJECT_DIR/frontend" && npm ls --depth=0 --silent >/dev/null 2>&1); then
  echo "Installing frontend dependencies from package-lock.json..."
  install_npm_dependencies "$PROJECT_DIR/frontend" "frontend"
fi

"$SCRIPT_DIR/localnet-start.sh"
"$SCRIPT_DIR/localnet-deploy.sh"

if curl -fsS --max-time 2 "$APP_URL/health" >/dev/null 2>&1; then
  echo "Port 3000 became occupied while preparing the local environment." >&2
  exit 1
fi

echo "Starting local Aptos CLOB Swap application..."
(cd "$PROJECT_DIR/offchain" && npm run build:frontend)
PROJECTION_SQLITE_PATH="${PROJECTION_SQLITE_PATH:-${MEME_SQLITE_PATH:-$LOCALNET_DIR/projections.sqlite}}"
# local-dev.sh creates a fresh ledger, so its prior projection must not survive.
rm -f \
  "$PROJECTION_SQLITE_PATH" \
  "$PROJECTION_SQLITE_PATH-wal" \
  "$PROJECTION_SQLITE_PATH-shm" \
  "$LOCALNET_DIR/meme-projection.sqlite" \
  "$LOCALNET_DIR/meme-projection.sqlite-wal" \
  "$LOCALNET_DIR/meme-projection.sqlite-shm"
(
  cd "$PROJECT_DIR/offchain"
  exec nohup env \
    DEPLOYMENT_CONFIG="$DEPLOYMENT_FILE" \
    PROJECTION_SQLITE_PATH="$PROJECTION_SQLITE_PATH" \
    node src/server.js
) >"$LOCALNET_DIR/app.stdout.log" 2>&1 &
app_pid=$!
echo "$app_pid" >"$LOCALNET_DIR/app.pid"

if ! wait_for_url "$APP_URL/health" 60; then
  echo "Application failed to become ready." >&2
  tail -n 80 "$LOCALNET_DIR/app.stdout.log" >&2 || true
  stop_pid_file "$LOCALNET_DIR/app.pid" "local application" || true
  exit 1
fi

echo "Preparing local Bot accounts and trading balances..."
bot_prepare_output="$(node "$PROJECT_DIR/offchain/bot/prepare-local.js" \
  --deployment "$DEPLOYMENT_FILE" \
  --output "$BOT_ENV_FILE" \
  --state "$BOT_STATE_FILE" \
  --meme-state "$MEME_BOT_STATE_FILE")"
bot_accounts="$(tail -n 1 <<<"$bot_prepare_output")"

echo "Starting local CLOB liquidity and Meme launch Bot workers..."
rm -f "$BOT_STATE_FILE" "$MEME_BOT_STATE_FILE" "$LOCALNET_DIR/bot.stdout.log"
(
  cd "$PROJECT_DIR/offchain"
  set -a
  source "$BOT_ENV_FILE"
  set +a
  exec nohup node bot/bot.js
) >"$LOCALNET_DIR/bot.stdout.log" 2>&1 &
bot_pid=$!
echo "$bot_pid" >"$LOCALNET_DIR/bot.pid"

bot_ready=0
for ((attempt = 1; attempt <= 60; attempt += 1)); do
  if ! kill -0 "$bot_pid" >/dev/null 2>&1; then
    break
  fi
  if grep -q '"event":"preflight"' "$LOCALNET_DIR/bot.stdout.log" 2>/dev/null; then
    bot_ready=1
    break
  fi
  sleep 1
done
if [[ "$bot_ready" != "1" ]]; then
  echo "Local Bot failed to become ready." >&2
  tail -n 80 "$LOCALNET_DIR/bot.stdout.log" >&2 || true
  stop_pid_file "$LOCALNET_DIR/bot.pid" "local trading Bot" || true
  stop_pid_file "$LOCALNET_DIR/app.pid" "local application" || true
  exit 1
fi

module_address="$(jq -r '.moduleAddress' "$DEPLOYMENT_FILE")"
echo "Local development environment is ready."
echo "  App: $APP_URL"
echo "  REST: $REST_URL"
echo "  Faucet: $FAUCET_URL"
echo "  Module address: $module_address"
echo "  Projection database: $PROJECTION_SQLITE_PATH"
echo "  Bot maker: $(jq -r '.maker' <<<"$bot_accounts")"
echo "  Bot taker: $(jq -r '.taker' <<<"$bot_accounts")"
echo "  Bot log: $LOCALNET_DIR/bot.stdout.log"

if [[ "${APTOS_LOCAL_DETACH:-0}" == "1" ]]; then
  echo "  Mode: detached"
  trap - EXIT INT TERM
  exit 0
fi

echo "Press Ctrl-C to stop the Bot, application, and Localnet."
while kill -0 "$app_pid" >/dev/null 2>&1 && kill -0 "$bot_pid" >/dev/null 2>&1; do
  sleep 1
done
if ! kill -0 "$bot_pid" >/dev/null 2>&1; then
  echo "Local Bot stopped unexpectedly." >&2
  tail -n 80 "$LOCALNET_DIR/bot.stdout.log" >&2 || true
  exit 1
fi
