#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FUND_ACCOUNT=1
START_ARGS=()

usage() {
  cat <<'EOF'
Publish Aptos CLOB Swap to Devnet, then run frontend/backend in Docker.

Usage:
  scripts/devnet-docker-deploy.sh [options]

Options:
  --no-fund             Do not request Faucet APT for the publisher
  --with-bot            Start the optional Devnet Bot profile
  --bot-env <path>      Bot environment file
  --env-file <path>     Docker settings file
  --node-api-key <path> Aptos node API key file
  --port <port>         Host frontend port (default: 3300)
  --bind <address>      Host bind address (default: 127.0.0.1)
  --no-build            Reuse existing Docker images
  -h, --help            Show this help

Contract compilation/publication runs on the host with the isolated Aptos CLI
profile. Only public deployment metadata is mounted into the containers.
EOF
}

while (($# > 0)); do
  case "$1" in
    --no-fund) FUND_ACCOUNT=0; shift ;;
    --with-bot) START_ARGS+=(--with-bot); shift ;;
    --bot-env|--env-file|--node-api-key|--port|--bind)
      START_ARGS+=("$1" "${2:?Missing value for $1}")
      shift 2
      ;;
    --no-build) START_ARGS+=(--no-build); shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

deploy_args=(--no-start)
if [[ "$FUND_ACCOUNT" == "0" ]]; then
  deploy_args+=(--no-fund)
fi

echo "Step 1/2: validating, testing, and publishing the Move package to Devnet..."
"$SCRIPT_DIR/devnet-redeploy.sh" "${deploy_args[@]}"

echo "Step 2/2: building and starting the Docker application..."
if ((${#START_ARGS[@]} == 0)); then
  exec "$SCRIPT_DIR/devnet-docker-start.sh"
fi
exec "$SCRIPT_DIR/devnet-docker-start.sh" "${START_ARGS[@]}"
