#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ENV_FILE="${APTOS_DEVNET_ENV_FILE:-$PROJECT_DIR/.devnet/profile.env}"
DEPLOYMENT_FILE="${APTOS_DEVNET_DEPLOYMENT_FILE:-$PROJECT_DIR/.devnet/deployment.json}"
START_APP=1
FUND_ACCOUNT=1
START_ARGS=()

usage() {
  cat <<'EOF'
Initialize, publish, verify, and optionally start Aptos CLOB Swap on Devnet.

Usage:
  scripts/devnet-redeploy.sh [options]

Options:
  --no-fund             Reuse the profile without requesting Faucet APT
  --no-start            Stop after writing .devnet/deployment.json
  --port <port>         Port passed to devnet-start.sh (default: 3000)
  --install             Reinstall npm dependencies before starting
  --skip-install        Do not install missing npm dependencies
  -h, --help            Show this help

The workflow runs the Devnet compatibility gate, initializes/reuses the
isolated profile, publishes the Move package, verifies it, and starts the app.
NODE_API_KEY and FAUCET_AUTH_TOKEN are read from the current shell when set.
EOF
}

while (($# > 0)); do
  case "$1" in
    --no-fund) FUND_ACCOUNT=0; shift ;;
    --no-start) START_APP=0; shift ;;
    --port) START_ARGS+=(--port "${2:?Missing value for --port}"); shift 2 ;;
    --install) START_ARGS+=(--install); shift ;;
    --skip-install) START_ARGS+=(--skip-install); shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

echo "Step 1/4: checking Devnet chain and framework dependencies..."
"$SCRIPT_DIR/devnet-deploy.sh" --check-only

echo "Step 2/4: initializing the isolated Devnet profile..."
init_args=(--env-file "$ENV_FILE")
if [[ "$FUND_ACCOUNT" == "0" ]]; then
  init_args+=(--no-fund)
fi
"$SCRIPT_DIR/devnet-init.sh" "${init_args[@]}"

# Load the generated profile paths without exposing its private key.
source "$ENV_FILE"

echo "Step 3/4: compiling, testing, publishing, and verifying the package..."
"$SCRIPT_DIR/devnet-deploy.sh" \
  --profile "$APTOS_DEVNET_PROFILE" \
  --profile-dir "$APTOS_DEVNET_PROFILE_DIR" \
  --deployment "$DEPLOYMENT_FILE" \
  --no-fund

if [[ "$START_APP" == "0" ]]; then
  echo "Step 4/4: deployment complete; application start was skipped."
  echo "Start it later with ./scripts/devnet-start.sh"
  exit 0
fi

echo "Step 4/4: starting the Devnet application..."
if ((${#START_ARGS[@]} == 0)); then
  exec "$SCRIPT_DIR/devnet-start.sh" \
    --deployment "$DEPLOYMENT_FILE" \
    --env-file "$ENV_FILE"
fi
exec "$SCRIPT_DIR/devnet-start.sh" \
  --deployment "$DEPLOYMENT_FILE" \
  --env-file "$ENV_FILE" \
  "${START_ARGS[@]}"
