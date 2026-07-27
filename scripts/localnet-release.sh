#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SERVICES=1

usage() {
  cat <<'EOF'
Publish and verify the complete Aptos CLOB Swap + Meme V2 package on Localnet.

Usage:
  scripts/localnet-release.sh [options]

Options:
  --contracts-only  Start Localnet and publish contracts without API/UI/Bot
  -h, --help        Show this help

The default workflow creates a fresh script-managed Localnet, publishes and
initializes the combined Move package, creates the test market, enables the
Localnet Meme template, starts the API/frontend and funded liquidity Bot, then
verifies the public deployment state. It runs detached and leaves services up;
stop them with ./scripts/local-dev-stop.sh.
EOF
}

while (($# > 0)); do
  case "$1" in
    --contracts-only) SERVICES=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

command -v curl >/dev/null 2>&1 || {
  echo "Required command not found: curl" >&2
  exit 1
}
command -v jq >/dev/null 2>&1 || {
  echo "Required command not found: jq" >&2
  exit 1
}

if [[ "$SERVICES" == "1" ]]; then
  echo "Step 1/2: starting a complete detached Localnet release..."
  APTOS_LOCAL_DETACH=1 "$SCRIPT_DIR/local-dev.sh"
else
  echo "Step 1/2: starting Localnet and publishing the combined Move package..."
  "$SCRIPT_DIR/localnet-start.sh"
  "$SCRIPT_DIR/localnet-deploy.sh"
fi

DEPLOYMENT_FILE="${APTOS_LOCALNET_DIR:-$PROJECT_DIR/.localnet}/deployment.json"
REST_URL="${APTOS_LOCAL_REST_URL:-http://127.0.0.1:8080/v1}"
APP_URL="${APTOS_LOCAL_APP_URL:-http://127.0.0.1:3000}"

echo "Step 2/2: verifying Localnet release state..."
if ! jq -e '
  .configured == true and
  .network == "local" and
  (.moduleAddress | type == "string" and length > 2) and
  (.market.id == "0") and
  (.market.enabled == true) and
  (.meme.creationEnabled == true)
' "$DEPLOYMENT_FILE" >/dev/null; then
  echo "Invalid Localnet deployment record: $DEPLOYMENT_FILE" >&2
  exit 1
fi

module_address="$(jq -r '.moduleAddress' "$DEPLOYMENT_FILE")"
curl -fsS --max-time 5 "$REST_URL/accounts/$module_address/module/swap_router" >/dev/null
curl -fsS --max-time 5 "$REST_URL/accounts/$module_address/module/meme_launchpad" >/dev/null

if [[ "$SERVICES" == "1" ]]; then
  health="$(curl -fsS --max-time 10 "$APP_URL/health")"
  jq -e '.status == "ok"' <<<"$health" >/dev/null
  bot_pid_file="${APTOS_LOCALNET_DIR:-$PROJECT_DIR/.localnet}/bot.pid"
  if [[ ! -f "$bot_pid_file" ]] || ! kill -0 "$(cat "$bot_pid_file")" >/dev/null 2>&1; then
    echo "Localnet Bot is not running after release." >&2
    exit 1
  fi
fi

echo "Localnet release verified."
echo "  Module: $module_address"
echo "  REST: $REST_URL"
echo "  Deployment: $DEPLOYMENT_FILE"
if [[ "$SERVICES" == "1" ]]; then
  echo "  Application: $APP_URL"
  echo "  Bot: running"
fi
