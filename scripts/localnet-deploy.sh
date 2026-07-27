#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

require_command curl
require_command jq
require_command node
ensure_aptos_cli

if ! curl -fsS --max-time 2 "$REST_URL" >/dev/null 2>&1; then
  echo "Localnet is not running. Run scripts/localnet-start.sh first." >&2
  exit 1
fi

node "$PROJECT_DIR/offchain/scripts/check-network-deps.js" --url "$REST_URL"

mkdir -p "$DEPLOYER_DIR"
if [[ ! -f "$DEPLOYER_DIR/.aptos/config.yaml" ]]; then
  echo "Creating deterministic local deployer profile..."
  (
    cd "$DEPLOYER_DIR"
    "$APTOS_BIN" init \
      --network custom \
      --rest-url "$REST_URL" \
      --faucet-url "$FAUCET_URL" \
      --random-seed "$DEPLOYER_SEED" \
      --profile "$DEPLOYER_PROFILE" \
      --assume-yes \
      </dev/null
  )
fi

profile_json="$(cd "$DEPLOYER_DIR" && "$APTOS_BIN" config show-profiles --profile "$DEPLOYER_PROFILE")"
deployer_address="$(jq -r --arg profile "$DEPLOYER_PROFILE" '.Result[$profile].account // empty' <<<"$profile_json")"
if [[ -z "$deployer_address" ]]; then
  echo "Unable to read local deployer address." >&2
  exit 1
fi
deployer_address="0x${deployer_address#0x}"
named_addresses="aptos_clob_swap=$deployer_address,aptos_meme_launch_v2=$deployer_address"

echo "Funding local deployer $deployer_address..."
"$APTOS_BIN" account fund-with-faucet \
  --account "$deployer_address" \
  --amount "${APTOS_LOCAL_FUND_AMOUNT:-10000000000}" \
  --faucet-url "$FAUCET_URL" \
  --url "$REST_URL" >/dev/null

echo "Compiling and testing Aptos CLOB Swap..."
"$APTOS_BIN" move compile \
  --package-dir "$PROJECT_DIR" \
  --named-addresses "$named_addresses" \
  --skip-fetch-latest-git-deps
"$APTOS_BIN" move test \
  --package-dir "$PROJECT_DIR" \
  --named-addresses "$named_addresses" \
  --skip-fetch-latest-git-deps

echo "Publishing Aptos CLOB Swap to Localnet..."
(
  cd "$DEPLOYER_DIR"
  "$APTOS_BIN" move publish \
    --package-dir "$PROJECT_DIR" \
    --named-addresses "$named_addresses" \
    --profile "$DEPLOYER_PROFILE" \
    --included-artifacts none \
    --skip-fetch-latest-git-deps \
    --assume-yes
)

curl -fsS "$REST_URL/accounts/$deployer_address/module/swap_router" >/dev/null

view_call() {
  local function_id="$1"
  local arguments="${2:-[]}"
  curl -fsS -X POST "$REST_URL/view" \
    -H "Content-Type: application/json" \
    -d "{\"function\":\"$function_id\",\"type_arguments\":[],\"arguments\":$arguments}"
}

market_count="$(view_call "$deployer_address::swap_market_registry::market_count" | jq -r '.[0]')"
if [[ "$market_count" == "0" ]]; then
  echo "Initializing the local tBASE/tQUOTE market..."
  for attempt in 1 2 3; do
    if (
      cd "$DEPLOYER_DIR"
      "$APTOS_BIN" move run \
        --function-id "$deployer_address::test_faucet::initialize_test_market" \
        --profile "$DEPLOYER_PROFILE" \
        --gas-unit-price 100 \
        --max-gas 1000000 \
        --expiration-secs 120 \
        --connection-timeout-secs 120 \
        --assume-yes
    ); then
      break
    fi
    if [[ "$(view_call "$deployer_address::swap_market_registry::market_count" | jq -r '.[0]')" != "0" ]]; then
      break
    fi
    if [[ "$attempt" == "3" ]]; then
      echo "Failed to initialize the local market after 3 attempts." >&2
      exit 1
    fi
    sleep 3
  done
fi

echo "Initializing Meme Launch V2 for Localnet..."
"$SCRIPT_DIR/meme-v2-deploy.sh" \
  --network local \
  --config "$PROJECT_DIR/config/meme-v2.local.json" \
  --deployment "$LOCALNET_DIR/meme-v2-deployment.json" \
  --enable-creation \
  --skip-tests \
  --skip-publish

asset_addresses="$(view_call "$deployer_address::test_faucet::asset_addresses")"
base_asset="$(jq -r '.[0]' <<<"$asset_addresses")"
quote_asset="$(jq -r '.[1]' <<<"$asset_addresses")"
market_engine="$(view_call "$deployer_address::swap_router::market_engine_address" '["0"]' | jq -r '.[0]')"
curl -fsS "$REST_URL/accounts/$deployer_address/module/test_faucet" >/dev/null
[[ "$(view_call "$deployer_address::swap_market_registry::market_exists" '["0"]' | jq -r '.[0]')" == "true" ]]

ledger_info="$(curl -fsS "$REST_URL")"
chain_id="$(jq -r '.chain_id' <<<"$ledger_info")"
ledger_version="$(jq -r '.ledger_version' <<<"$ledger_info")"
controller_address="$(jq -r '.controllerAddress' "$LOCALNET_DIR/meme-v2-deployment.json")"
template_id="$(jq -r '.templateId' "$LOCALNET_DIR/meme-v2-deployment.json")"
jq -n \
  --arg moduleAddress "$deployer_address" \
  --arg restUrl "$REST_URL" \
  --arg faucetUrl "$FAUCET_URL" \
  --arg profile "$DEPLOYER_PROFILE" \
  --arg baseAsset "$base_asset" \
  --arg quoteAsset "$quote_asset" \
  --arg marketEngine "$market_engine" \
  --arg ledgerVersion "$ledger_version" \
  --arg controllerAddress "$controller_address" \
  --arg templateId "$template_id" \
  --argjson chainId "$chain_id" \
  '{
    configured: true,
    network: "local",
    moduleAddress: $moduleAddress,
    restUrl: $restUrl,
    faucetUrl: $faucetUrl,
    chainId: $chainId,
    ledgerVersion: $ledgerVersion,
    profile: $profile,
    aptFaucetAmount: "1000000000",
    meme: {
      controllerAddress: $controllerAddress,
      templateId: $templateId,
      creationEnabled: true
    },
    assets: {
      base: {address: $baseAsset, symbol: "tBASE", decimals: 0},
      quote: {address: $quoteAsset, symbol: "tQUOTE", decimals: 0}
    },
    market: {
      id: "0",
      engineAddress: $marketEngine,
      priceScale: "100",
      lotSize: "10",
      feeBps: "30",
      enabled: true
    }
  }' \
  >"$DEPLOYMENT_FILE"

echo "Local deployment is ready."
echo "  Module address: $deployer_address"
echo "  tBASE asset: $base_asset"
echo "  tQUOTE asset: $quote_asset"
echo "  Deployment config: $DEPLOYMENT_FILE"
