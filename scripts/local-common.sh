#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"
if [[ -n "${APTOS_BIN:-}" ]]; then
  APTOS_BIN="$APTOS_BIN"
elif [[ -x "$REPO_ROOT/target/release/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/release/aptos"
else
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi
LOCALNET_DIR="${APTOS_LOCALNET_DIR:-$PROJECT_DIR/.localnet}"
NODE_DIR="$LOCALNET_DIR/node"
REST_URL="${APTOS_LOCAL_REST_URL:-http://127.0.0.1:8080/v1}"
FAUCET_URL="${APTOS_LOCAL_FAUCET_URL:-http://127.0.0.1:8081}"
READY_URL="${APTOS_LOCAL_READY_URL:-http://127.0.0.1:8070/}"
APP_URL="${APTOS_LOCAL_APP_URL:-http://127.0.0.1:3000}"
LOCALNET_SEED="${APTOS_LOCALNET_SEED:-$(printf '%064x' 637)}"
DEPLOYER_SEED="${APTOS_LOCAL_DEPLOYER_SEED:-$(printf '%064x' 638)}"
DEPLOYER_PROFILE="${APTOS_LOCAL_PROFILE:-local-deployer}"
DEPLOYER_DIR="$LOCALNET_DIR/deployer"
DEPLOYMENT_FILE="$LOCALNET_DIR/deployment.json"
BOT_ENV_FILE="$LOCALNET_DIR/bot.env"
BOT_STATE_FILE="$LOCALNET_DIR/bot-state.json"
MEME_BOT_STATE_FILE="$LOCALNET_DIR/meme-bot-state.json"

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

ensure_aptos_cli() {
  if [[ ! -x "$APTOS_BIN" ]]; then
    echo "Building Aptos CLI..."
    (cd "$REPO_ROOT" && cargo build -p aptos)
  fi
}

wait_for_url() {
  local url="$1"
  local attempts="${2:-120}"
  local index
  for ((index = 1; index <= attempts; index += 1)); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

wait_for_url_down() {
  local url="$1"
  local attempts="${2:-60}"
  local index
  for ((index = 1; index <= attempts; index += 1)); do
    if ! curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

stop_pid_file() {
  local pid_file="$1"
  local label="$2"
  if [[ ! -f "$pid_file" ]]; then
    return 1
  fi
  local pid
  pid="$(cat "$pid_file")"
  if kill -0 "$pid" >/dev/null 2>&1; then
    echo "Stopping $label (PID $pid)..."
    kill "$pid"
    local index
    for ((index = 1; index <= 30; index += 1)); do
      if ! kill -0 "$pid" >/dev/null 2>&1; then
        break
      fi
      sleep 1
    done
  fi
  rm -f "$pid_file"
  return 0
}
