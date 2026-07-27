#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DEPLOYMENT_FILE="${APTOS_DEVNET_DEPLOYMENT_FILE:-$PROJECT_DIR/.devnet/deployment.json}"
BASE_URL="${APTOS_DEVNET_APP_URL:-http://127.0.0.1:3300}"

usage() {
  cat <<'EOF'
Verify the Devnet contract and Docker-served application.

Usage:
  scripts/devnet-docker-verify.sh [options]

Options:
  --deployment <path>  Devnet deployment JSON
  --base-url <url>     Frontend/API origin (default: http://127.0.0.1:3300)
  -h, --help           Show this help
EOF
}

while (($# > 0)); do
  case "$1" in
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --base-url) BASE_URL="${2:?Missing value for --base-url}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

command -v curl >/dev/null 2>&1 || { echo "Required command not found: curl" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "Required command not found: jq" >&2; exit 1; }
[[ -f "$DEPLOYMENT_FILE" ]] || { echo "Deployment file not found: $DEPLOYMENT_FILE" >&2; exit 1; }

BASE_URL="${BASE_URL%/}"
module_address="$(jq -r '.moduleAddress // empty' "$DEPLOYMENT_FILE")"
rest_url="$(jq -r '.restUrl // empty' "$DEPLOYMENT_FILE")"
expected_chain_id="$(jq -r '.chainId // empty' "$DEPLOYMENT_FILE")"
if [[ -z "$module_address" || -z "$rest_url" || -z "$expected_chain_id" ]]; then
  echo "Deployment file is missing moduleAddress, restUrl, or chainId." >&2
  exit 1
fi
rest_url="${rest_url%/}"

health="$(curl -fsS --max-time 10 "$BASE_URL/health")"
jq -e '.status == "ok"' <<<"$health" >/dev/null

app_config="$(curl -fsS --max-time 10 "$BASE_URL/v1/config")"
app_module="$(jq -r '.moduleAddress // empty' <<<"$app_config")"
app_chain_id="$(jq -r '.chainId // empty' <<<"$app_config")"
if [[ "$app_module" != "$module_address" || "$app_chain_id" != "$expected_chain_id" ]]; then
  echo "Application deployment config does not match $DEPLOYMENT_FILE." >&2
  exit 1
fi

ledger="$(curl -fsS --max-time 15 "$rest_url")"
actual_chain_id="$(jq -r '.chain_id // empty' <<<"$ledger")"
if [[ "$actual_chain_id" != "$expected_chain_id" ]]; then
  echo "Devnet chain ID changed: expected $expected_chain_id, received ${actual_chain_id:-unknown}." >&2
  echo "Republish and regenerate deployment.json before trading." >&2
  exit 1
fi

curl -fsS --max-time 15 "$rest_url/accounts/$module_address/module/swap_router" >/dev/null
curl -fsS --max-time 15 "$rest_url/accounts/$module_address/module/meme_launchpad" >/dev/null

release_mode="$(jq -r '.releaseMode // empty' "$DEPLOYMENT_FILE")"
if [[ "$release_mode" == "devnet-canary" ]]; then
  controller_address="$(jq -r '.meme.controllerAddress // empty' "$DEPLOYMENT_FILE")"
  recorded_creation="$(jq -r '.meme.creationEnabled // empty' "$DEPLOYMENT_FILE")"
  if [[ -z "$controller_address" || "$recorded_creation" != "false" ]]; then
    echo "Devnet canary deployment must record a Controller and closed creation." >&2
    exit 1
  fi
  creation_payload="$(jq -nc \
    --arg function "$module_address::meme_config::creation_enabled" \
    '{function: $function, type_arguments: [], arguments: []}')"
  creation_enabled="$(curl -fsS --max-time 15 -X POST "$rest_url/view" \
    -H 'Content-Type: application/json' \
    -d "$creation_payload" | jq -r '.[0]')"
  adapter_payload="$(jq -nc \
    --arg function "$module_address::meme_market_adapter::is_integrator_authorized" \
    --arg controller "$controller_address" \
    '{function: $function, type_arguments: [], arguments: [$controller]}')"
  adapter_authorized="$(curl -fsS --max-time 15 -X POST "$rest_url/view" \
    -H 'Content-Type: application/json' \
    -d "$adapter_payload" | jq -r '.[0]')"
  if [[ "$creation_enabled" != "false" || "$adapter_authorized" != "true" ]]; then
    echo "Unsafe Meme V2 runtime state: creation=$creation_enabled adapter=$adapter_authorized." >&2
    exit 1
  fi
fi

markets="$(curl -fsS --max-time 20 "$BASE_URL/v1/markets")"
jq -e '.markets | type == "array"' <<<"$markets" >/dev/null
market_count="$(jq '.markets | length' <<<"$markets")"

echo "Devnet verification passed."
echo "  Chain ID: $actual_chain_id"
echo "  Module: $module_address"
if [[ "$release_mode" == "devnet-canary" ]]; then
  echo "  Meme creation: closed"
  echo "  Controller Adapter: authorized"
fi
echo "  Markets: $market_count"
echo "  Application: $BASE_URL"
