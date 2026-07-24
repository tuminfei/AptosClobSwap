#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

require_command curl
require_command node
require_command npm

started_local=false
if [[ "${LOCAL_E2E_FRESH:-0}" == "1" ]]; then
  "$SCRIPT_DIR/local-dev-stop.sh"
fi
if ! curl -fsS --max-time 2 "$APP_URL/health" >/dev/null 2>&1; then
  echo "Local application is not running; starting the complete Localnet environment..."
  APTOS_LOCAL_DETACH=1 "$SCRIPT_DIR/local-dev.sh"
  started_local=true
fi

cleanup() {
  if [[ "$started_local" == "true" && "${LOCAL_E2E_KEEP_RUNNING:-0}" != "1" ]]; then
    "$SCRIPT_DIR/local-dev-stop.sh" || true
  fi
}
trap cleanup EXIT INT TERM

if ! wait_for_url "$APP_URL/health" 90; then
  echo "Local application did not become ready for Web Wallet E2E." >&2
  exit 1
fi

if [[ "${LOCAL_E2E_SKIP_CHAIN:-0}" != "1" ]]; then
  echo "Running real Localnet Web Wallet operations..."
  LOCAL_E2E_APP_URL="$APP_URL" \
  LOCAL_E2E_DEPLOYMENT="$DEPLOYMENT_FILE" \
    node "$PROJECT_DIR/offchain/scripts/local-web-wallet-e2e.js"
fi

if [[ "${LOCAL_E2E_SKIP_PAGES:-0}" != "1" ]]; then
  "$SCRIPT_DIR/test-local-pages.sh"
fi

echo "Local Web Wallet and page test suite passed."
