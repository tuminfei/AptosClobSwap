#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

DEPLOYMENT_FILE="${APTOS_DEVNET_DEPLOYMENT_FILE:-$PROJECT_DIR/.devnet/deployment.json}"
ENV_FILE="${APTOS_DEVNET_ENV_FILE:-$PROJECT_DIR/.devnet/profile.env}"
PORT="${PORT:-3000}"
INSTALL_MODE="missing"

usage() {
  cat <<'EOF'
Start Aptos CLOB Swap with an existing Devnet deployment.

Usage:
  scripts/devnet-start.sh [options]

Options:
  --deployment <path>  Deployment JSON (default: .devnet/deployment.json)
  --env-file <path>    Safe profile environment (default: .devnet/profile.env)
  --port <port>        HTTP port (default: 3000)
  --install            Reinstall offchain and frontend npm dependencies
  --skip-install       Do not install missing npm dependencies
  -h, --help           Show this help

NODE_API_KEY is read from the current shell when present. The script never
prints or persists it.
EOF
}

while (($# > 0)); do
  case "$1" in
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --port) PORT="${2:?Missing value for --port}"; shift 2 ;;
    --install) INSTALL_MODE="always"; shift ;;
    --skip-install) INSTALL_MODE="never"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

require_command jq
require_command node
require_command npm

if ! [[ "$PORT" =~ ^[1-9][0-9]*$ ]] || ((PORT > 65535)); then
  echo "Port must be an integer between 1 and 65535." >&2
  exit 2
fi

if [[ ! -f "$DEPLOYMENT_FILE" ]]; then
  echo "Devnet deployment file not found: $DEPLOYMENT_FILE" >&2
  echo "Run ./scripts/devnet-release.sh to initialize and publish Devnet first." >&2
  exit 1
fi

if ! jq -e '
  .configured == true and
  .network == "devnet" and
  (.moduleAddress | type == "string" and length > 2) and
  (.restUrl | type == "string" and length > 0)
' "$DEPLOYMENT_FILE" >/dev/null; then
  echo "Invalid Devnet deployment configuration: $DEPLOYMENT_FILE" >&2
  exit 1
fi

if [[ -f "$ENV_FILE" ]]; then
  # profile.env contains only public paths/endpoints and the publisher address.
  source "$ENV_FILE"
fi

install_dependencies() {
  echo "Installing offchain npm dependencies..."
  npm --prefix "$PROJECT_DIR/offchain" ci
  echo "Installing frontend npm dependencies..."
  npm --prefix "$PROJECT_DIR/frontend" ci
}

dependencies_missing=0
[[ -d "$PROJECT_DIR/offchain/node_modules" ]] || dependencies_missing=1
[[ -d "$PROJECT_DIR/frontend/node_modules" ]] || dependencies_missing=1

if [[ "$INSTALL_MODE" == "always" ]] || \
  [[ "$INSTALL_MODE" == "missing" && "$dependencies_missing" == "1" ]]; then
  install_dependencies
elif [[ "$INSTALL_MODE" == "never" && "$dependencies_missing" == "1" ]]; then
  echo "npm dependencies are missing. Rerun without --skip-install." >&2
  exit 1
fi

module_address="$(jq -r '.moduleAddress' "$DEPLOYMENT_FILE")"
rest_url="$(jq -r '.restUrl' "$DEPLOYMENT_FILE")"

echo "Starting Aptos CLOB Swap on Devnet"
echo "  Module: $module_address"
echo "  RPC: $rest_url"
echo "  App: http://127.0.0.1:$PORT"

cd "$PROJECT_DIR"
export DEPLOYMENT_CONFIG="$DEPLOYMENT_FILE"
export PROJECTION_SQLITE_PATH="${PROJECTION_SQLITE_PATH:-${MEME_SQLITE_PATH:-$PROJECT_DIR/.devnet/projections.sqlite}}"
legacy_projection="$PROJECT_DIR/.devnet/meme-projection.sqlite"
if [[ "$PROJECTION_SQLITE_PATH" == "$PROJECT_DIR/.devnet/projections.sqlite" ]] \
  && [[ ! -e "$PROJECTION_SQLITE_PATH" ]] \
  && [[ -e "$legacy_projection" ]]; then
  for suffix in "" "-wal" "-shm"; do
    if [[ -e "$legacy_projection$suffix" ]]; then
      mv "$legacy_projection$suffix" "$PROJECTION_SQLITE_PATH$suffix"
    fi
  done
fi
export PORT
exec npm --prefix offchain start
