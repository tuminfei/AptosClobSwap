#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

require_command curl
require_command jq
ensure_aptos_cli
mkdir -p "$LOCALNET_DIR" "$NODE_DIR"

if curl -fsS --max-time 2 "$REST_URL" >/dev/null 2>&1; then
  chain_id="$(curl -fsS "$REST_URL" | jq -r '.chain_id')"
  echo "Aptos Localnet is already running (chain ID $chain_id)."
  exit 0
fi

rm -f "$LOCALNET_DIR/localnet.pid"
echo "Starting Aptos Localnet..."
localnet_args=(
  --test-dir "$NODE_DIR"
  --seed "$LOCALNET_SEED"
  --assume-yes
)
if [[ "${APTOS_LOCALNET_FORCE_RESTART:-1}" == "1" ]]; then
  localnet_args+=(--force-restart)
fi

nohup "$APTOS_BIN" node run-localnet "${localnet_args[@]}" \
  >"$LOCALNET_DIR/localnet.stdout.log" 2>&1 &
localnet_pid=$!
echo "$localnet_pid" >"$LOCALNET_DIR/localnet.pid"

localnet_ready=0
for ((attempt = 1; attempt <= 180; attempt += 1)); do
  if ! kill -0 "$localnet_pid" >/dev/null 2>&1; then
    break
  fi
  if curl -fsS --max-time 2 "$READY_URL" >/dev/null 2>&1 &&
    curl -fsS --max-time 2 "$REST_URL" >/dev/null 2>&1 &&
    curl -sS --max-time 2 -o /dev/null "$FAUCET_URL" 2>/dev/null; then
    localnet_ready=1
    break
  fi
  sleep 1
done

if [[ "$localnet_ready" != "1" ]]; then
  echo "Localnet failed to become ready." >&2
  tail -n 80 "$LOCALNET_DIR/localnet.stdout.log" >&2 || true
  kill "$localnet_pid" >/dev/null 2>&1 || true
  rm -f "$LOCALNET_DIR/localnet.pid"
  exit 1
fi

chain_id="$(curl -fsS "$REST_URL" | jq -r '.chain_id')"
echo "Aptos Localnet is ready."
echo "  Chain ID: $chain_id"
echo "  REST: $REST_URL"
echo "  Faucet: $FAUCET_URL"
echo "  Ready: $READY_URL"
