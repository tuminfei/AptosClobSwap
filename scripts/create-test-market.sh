#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

TOKEN_NAME="${TOKEN_NAME:-}"
TOKEN_SYMBOL="${TOKEN_SYMBOL:-}"
TOKEN_DECIMALS="${TOKEN_DECIMALS:-}"
INITIAL_SUPPLY="${INITIAL_SUPPLY:-}"
PRICE_STEP_APT="${PRICE_STEP_APT:-}"
SIZE_STEP="${SIZE_STEP:-}"
TAKER_FEE_BPS="${TAKER_FEE_BPS:-}"
ICON_URI="${ICON_URI:-}"
PROJECT_URI="${PROJECT_URI:-}"
MARKET_COUNT="${MARKET_COUNT:-1}"
CREATION_MODE="${CREATION_MODE:-combined}"
PROFILE_DIR="${APTOS_PROFILE_DIR:-$DEPLOYER_DIR}"
MODULE_ADDRESS="${APTOS_CLOB_MODULE_ADDRESS:-}"
NO_PROMPT=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Create one or more test tokens and TOKEN/APT markets.

Usage:
  scripts/create-test-market.sh [options]

Options:
  --name <name>             Token name (default: Multi Market Token)
  --symbol <symbol>         Token symbol (default: MMT)
  --decimals <0-18>         Token display decimals (default: 8)
  --supply <amount>         Initial supply in display units (default: 1000000)
  --price-step <APT>        Minimum price increment in APT (default: 0.0001)
  --size-step <amount>      Minimum base order size (default: 0.0001)
  --fee-bps <0-1000>        Taker fee in basis points (default: 30)
  --icon-uri <uri>          Token icon URI
  --project-uri <uri>       Token project URI
  --count <number>          Number of markets to create; names are suffixed (default: 1)
  --creation-mode <mode>   combined (one transaction) or split (two transactions)
  --deployment <path>       Deployment JSON (default: .localnet/deployment.json)
  --profile <name>          Aptos CLI profile from deployment by default
  --profile-dir <path>      Directory containing .aptos/config.yaml
  --rest-url <url>          Aptos REST URL from deployment by default
  --module-address <addr>   Published Aptos CLOB Swap address
  --no-prompt               Use provided values and defaults without prompting
  --dry-run                 Validate and print transactions without submitting
  -h, --help                Show this help

Examples:
  scripts/create-test-market.sh

  scripts/create-test-market.sh --no-prompt --name "USD Test" --symbol USDT \
    --decimals 6 --supply 5000000 --price-step 0.0001 --size-step 0.01

  scripts/create-test-market.sh --no-prompt --name "Batch Token" --symbol BATCH --count 3

  scripts/create-test-market.sh --no-prompt --name "Split Token" --symbol SPLIT \
    --creation-mode split
EOF
}

while (($# > 0)); do
  case "$1" in
    --name) TOKEN_NAME="${2:?Missing value for --name}"; shift 2 ;;
    --symbol) TOKEN_SYMBOL="${2:?Missing value for --symbol}"; shift 2 ;;
    --decimals) TOKEN_DECIMALS="${2:?Missing value for --decimals}"; shift 2 ;;
    --supply) INITIAL_SUPPLY="${2:?Missing value for --supply}"; shift 2 ;;
    --price-step) PRICE_STEP_APT="${2:?Missing value for --price-step}"; shift 2 ;;
    --size-step) SIZE_STEP="${2:?Missing value for --size-step}"; shift 2 ;;
    --fee-bps) TAKER_FEE_BPS="${2:?Missing value for --fee-bps}"; shift 2 ;;
    --icon-uri) ICON_URI="${2:?Missing value for --icon-uri}"; shift 2 ;;
    --project-uri) PROJECT_URI="${2:?Missing value for --project-uri}"; shift 2 ;;
    --count) MARKET_COUNT="${2:?Missing value for --count}"; shift 2 ;;
    --creation-mode) CREATION_MODE="${2:?Missing value for --creation-mode}"; shift 2 ;;
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --profile) DEPLOYER_PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --module-address) MODULE_ADDRESS="${2:?Missing value for --module-address}"; shift 2 ;;
    --no-prompt) NO_PROMPT=1; shift ;;
    --dry-run) DRY_RUN=1; NO_PROMPT=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

prompt_value() {
  local variable="$1"
  local label="$2"
  local default_value="$3"
  local current_value="${!variable}"
  if [[ -n "$current_value" ]]; then
    return
  fi
  if [[ "$NO_PROMPT" == "0" && -t 0 ]]; then
    local entered
    read -r -p "$label [$default_value]: " entered
    printf -v "$variable" '%s' "${entered:-$default_value}"
  else
    printf -v "$variable" '%s' "$default_value"
  fi
}

prompt_value TOKEN_NAME "Token name" "Multi Market Token"
prompt_value TOKEN_SYMBOL "Token symbol" "MMT"
prompt_value TOKEN_DECIMALS "Token decimals" "8"
prompt_value INITIAL_SUPPLY "Initial supply" "1000000"
prompt_value PRICE_STEP_APT "Minimum price step in APT" "0.0001"
prompt_value SIZE_STEP "Minimum order size" "0.0001"
prompt_value TAKER_FEE_BPS "Taker fee in bps" "30"
prompt_value ICON_URI "Token icon URI (optional)" ""
prompt_value PROJECT_URI "Token project URI (optional)" ""

require_command node
require_command jq
require_command curl

decimal_to_units() {
  node - "$1" "$2" "$3" <<'NODE'
const [value, decimalsText, label] = process.argv.slice(2);
const decimals = Number(decimalsText);
if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
  throw new Error(`${label} decimals must be between 0 and 18`);
}
if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
  throw new Error(`${label} must be a non-negative decimal number`);
}
const [whole, fraction = ""] = value.split(".");
if (fraction.length > decimals) {
  throw new Error(`${label} supports at most ${decimals} decimal places`);
}
const units = BigInt(whole) * 10n ** BigInt(decimals)
  + BigInt(fraction.padEnd(decimals, "0") || "0");
if (units === 0n) throw new Error(`${label} must be greater than zero`);
if (units > (1n << 64n) - 1n) throw new Error(`${label} exceeds u64`);
process.stdout.write(units.toString());
NODE
}

if ! [[ "$TOKEN_DECIMALS" =~ ^[0-9]+$ ]] || ((TOKEN_DECIMALS > 18)); then
  echo "Token decimals must be an integer between 0 and 18." >&2
  exit 2
fi
if ! [[ "$TAKER_FEE_BPS" =~ ^[0-9]+$ ]] || ((TAKER_FEE_BPS > 1000)); then
  echo "Taker fee must be an integer between 0 and 1000 bps." >&2
  exit 2
fi
if ! [[ "$MARKET_COUNT" =~ ^[1-9][0-9]*$ ]] || ((MARKET_COUNT > 20)); then
  echo "Market count must be an integer between 1 and 20." >&2
  exit 2
fi
if [[ "$CREATION_MODE" != "combined" && "$CREATION_MODE" != "split" ]]; then
  echo "Creation mode must be combined or split." >&2
  exit 2
fi
if [[ -z "$TOKEN_NAME" || -z "$TOKEN_SYMBOL" ]]; then
  echo "Token name and symbol cannot be empty." >&2
  exit 2
fi
if ((${#TOKEN_NAME} > 32 || ${#TOKEN_SYMBOL} > 32)); then
  echo "Token name and symbol cannot exceed 32 characters." >&2
  exit 2
fi

initial_supply_units="$(decimal_to_units "$INITIAL_SUPPLY" "$TOKEN_DECIMALS" "Initial supply")"
price_scale="$(decimal_to_units "1" "$TOKEN_DECIMALS" "Price scale")"
tick_size="$(decimal_to_units "$PRICE_STEP_APT" 8 "Price step")"
lot_size="$(decimal_to_units "$SIZE_STEP" "$TOKEN_DECIMALS" "Order size step")"
normalized_symbol="$(printf '%s' "$TOKEN_SYMBOL" | tr '[:lower:]' '[:upper:]')"

if [[ -f "$DEPLOYMENT_FILE" ]]; then
  [[ -n "$MODULE_ADDRESS" ]] || MODULE_ADDRESS="$(jq -r '.moduleAddress // empty' "$DEPLOYMENT_FILE")"
  if [[ "$REST_URL" == "${APTOS_LOCAL_REST_URL:-http://127.0.0.1:8080/v1}" ]]; then
    REST_URL="$(jq -r '.restUrl // empty' "$DEPLOYMENT_FILE")"
  fi
  if [[ "$DEPLOYER_PROFILE" == "${APTOS_LOCAL_PROFILE:-local-deployer}" ]]; then
    DEPLOYER_PROFILE="$(jq -r '.profile // empty' "$DEPLOYMENT_FILE")"
  fi
fi

if [[ ! "$MODULE_ADDRESS" =~ ^0x[0-9a-fA-F]{1,64}$ ]]; then
  echo "A valid module address is required. Pass --module-address or a deployment file." >&2
  exit 2
fi
if [[ -z "$REST_URL" || -z "$DEPLOYER_PROFILE" ]]; then
  echo "REST URL and Aptos profile are required." >&2
  exit 2
fi

if [[ "$DRY_RUN" == "0" ]]; then
  ensure_aptos_cli
  if ! curl -fsS --max-time 3 "$REST_URL" >/dev/null; then
    echo "Aptos REST endpoint is unavailable: $REST_URL" >&2
    exit 1
  fi
  if [[ ! -f "$PROFILE_DIR/.aptos/config.yaml" ]]; then
    echo "Aptos profile config not found: $PROFILE_DIR/.aptos/config.yaml" >&2
    exit 1
  fi
fi

view_call() {
  local function_id="$1"
  local arguments="${2:-[]}"
  curl -fsS -X POST "$REST_URL/view" \
    -H "Content-Type: application/json" \
    -d "$(jq -nc --arg function "$function_id" --argjson arguments "$arguments" \
      '{function: $function, type_arguments: [], arguments: $arguments}')"
}

echo "Token market configuration"
echo "  Module: $MODULE_ADDRESS"
echo "  Profile: $DEPLOYER_PROFILE"
echo "  REST: $REST_URL"
echo "  Token: $TOKEN_NAME ($TOKEN_SYMBOL), $TOKEN_DECIMALS decimals"
echo "  Initial supply: $INITIAL_SUPPLY ($initial_supply_units units)"
echo "  Price step: $PRICE_STEP_APT APT ($tick_size octas)"
echo "  Size step: $SIZE_STEP ($lot_size units)"
echo "  Fee: $TAKER_FEE_BPS bps"
echo "  Markets to create: $MARKET_COUNT"
echo "  Creation mode: $CREATION_MODE"

for ((index = 1; index <= MARKET_COUNT; index += 1)); do
  market_name="$TOKEN_NAME"
  market_symbol="$normalized_symbol"
  if ((MARKET_COUNT > 1)); then
    market_name="$TOKEN_NAME $index"
    market_symbol="$normalized_symbol$index"
  fi
  if ((${#market_name} > 32 || ${#market_symbol} > 32)); then
    echo "Generated token name or symbol exceeds 32 characters: $market_name ($market_symbol)" >&2
    exit 2
  fi

  token_transaction=(
    "$APTOS_BIN" move run
    --function-id "$MODULE_ADDRESS::token_factory::create_token"
    --args
    "string:$market_name"
    "string:$market_symbol"
    "u8:$TOKEN_DECIMALS"
    "u64:$initial_supply_units"
    "string:$ICON_URI"
    "string:$PROJECT_URI"
    --profile "$DEPLOYER_PROFILE"
    --url "$REST_URL"
    --gas-unit-price "${APTOS_MARKET_GAS_PRICE:-100}"
    --max-gas "${APTOS_MARKET_MAX_GAS:-2000000}"
    --expiration-secs 120
    --connection-timeout-secs 120
    --assume-yes
  )
  combined_transaction=(
    "$APTOS_BIN" move run
    --function-id "$MODULE_ADDRESS::token_factory::create_token_and_apt_market"
    --args
    "string:$market_name"
    "string:$market_symbol"
    "u8:$TOKEN_DECIMALS"
    "u64:$initial_supply_units"
    "string:$ICON_URI"
    "string:$PROJECT_URI"
    "u64:$price_scale"
    "u64:$tick_size"
    "u64:$lot_size"
    "u64:$TAKER_FEE_BPS"
    --profile "$DEPLOYER_PROFILE"
    --url "$REST_URL"
    --gas-unit-price "${APTOS_MARKET_GAS_PRICE:-100}"
    --max-gas "${APTOS_MARKET_MAX_GAS:-2000000}"
    --expiration-secs 120
    --connection-timeout-secs 120
    --assume-yes
  )

  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'DRY RUN:'
    if [[ "$CREATION_MODE" == "combined" ]]; then
      printf ' %q' "${combined_transaction[@]}"
    else
      printf ' %q' "${token_transaction[@]}"
      printf '\nDRY RUN: then call %q move run --function-id %q --args %q %q %q %q %q' \
        "$APTOS_BIN" "$MODULE_ADDRESS::token_factory::create_apt_market" \
        'u64:<new-token-id>' "u64:$price_scale" "u64:$tick_size" "u64:$lot_size" "u64:$TAKER_FEE_BPS"
    fi
    printf '\n'
    continue
  fi

  market_before="$(view_call "$MODULE_ADDRESS::swap_market_registry::market_count" | jq -r '.[0]')"
  token_before="$(view_call "$MODULE_ADDRESS::token_factory::token_count" | jq -r '.[0]')"
  if [[ "$CREATION_MODE" == "combined" ]]; then
    echo "Creating $market_name and its APT market atomically..."
    (cd "$PROFILE_DIR" && "${combined_transaction[@]}")
  else
    echo "Creating token $market_name..."
    (cd "$PROFILE_DIR" && "${token_transaction[@]}")
    token_after_create="$(view_call "$MODULE_ADDRESS::token_factory::token_count" | jq -r '.[0]')"
    market_after_create="$(view_call "$MODULE_ADDRESS::swap_market_registry::market_count" | jq -r '.[0]')"
    if ((token_after_create != token_before + 1 || market_after_create != market_before)); then
      echo "Token transaction confirmed but registry counts did not advance as expected." >&2
      exit 1
    fi

    market_transaction=(
      "$APTOS_BIN" move run
      --function-id "$MODULE_ADDRESS::token_factory::create_apt_market"
      --args
      "u64:$token_before"
      "u64:$price_scale"
      "u64:$tick_size"
      "u64:$lot_size"
      "u64:$TAKER_FEE_BPS"
      --profile "$DEPLOYER_PROFILE"
      --url "$REST_URL"
      --gas-unit-price "${APTOS_MARKET_GAS_PRICE:-100}"
      --max-gas "${APTOS_MARKET_MAX_GAS:-2000000}"
      --expiration-secs 120
      --connection-timeout-secs 120
      --assume-yes
    )
    echo "Creating APT market for token $token_before..."
    if ! (cd "$PROFILE_DIR" && "${market_transaction[@]}"); then
      echo "Token $token_before was created, but market creation failed. Retry token_factory::create_apt_market with this token ID." >&2
      exit 1
    fi
  fi

  market_after="$(view_call "$MODULE_ADDRESS::swap_market_registry::market_count" | jq -r '.[0]')"
  token_after="$(view_call "$MODULE_ADDRESS::token_factory::token_count" | jq -r '.[0]')"
  if ((market_after != market_before + 1 || token_after != token_before + 1)); then
    echo "Transaction confirmed but registry counts did not advance as expected." >&2
    exit 1
  fi

  market_id="$market_before"
  token_id="$token_before"
  market_info="$(view_call "$MODULE_ADDRESS::swap_market_registry::market_info" "[\"$market_id\"]")"
  token_info="$(view_call "$MODULE_ADDRESS::token_factory::token_info" "[\"$token_id\"]")"
  market_engine="$(view_call "$MODULE_ADDRESS::swap_router::market_engine_address" "[\"$market_id\"]" | jq -r '.[0]')"

  jq -n \
    --arg tokenName "$market_name" \
    --arg tokenSymbol "$market_symbol" \
    --arg tokenId "$token_id" \
    --arg marketId "$market_id" \
    --arg metadata "$(jq -r '.[0]' <<<"$token_info")" \
    --arg engineAddress "$market_engine" \
    --arg baseAsset "$(jq -r '.[0]' <<<"$market_info")" \
    --arg quoteAsset "$(jq -r '.[1]' <<<"$market_info")" \
    --arg tickSize "$(jq -r '.[4]' <<<"$market_info")" \
    --arg lotSize "$(jq -r '.[5]' <<<"$market_info")" \
    '{
      tokenName: $tokenName,
      tokenSymbol: $tokenSymbol,
      tokenId: $tokenId,
      metadata: $metadata,
      marketId: $marketId,
      engineAddress: $engineAddress,
      pair: {baseAsset: $baseAsset, quoteAsset: $quoteAsset},
      precision: {tickSize: $tickSize, lotSize: $lotSize}
    }'
done

if [[ "$DRY_RUN" == "1" ]]; then
  echo "Dry run complete. No transactions were submitted."
else
  echo "Market creation complete. Refresh the frontend to see the new TOKEN/APT pairs."
fi
