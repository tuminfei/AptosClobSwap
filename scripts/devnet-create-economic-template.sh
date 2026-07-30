#!/usr/bin/env bash

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"
# shellcheck source=devnet-network.sh
source "$SCRIPT_DIR/devnet-network.sh"

DEVNET_DIR="${APTOS_DEVNET_DIR:-$PROJECT_DIR/.devnet}"
ENV_FILE="${APTOS_DEVNET_ENV_FILE:-$DEVNET_DIR/profile.env}"
DEPLOYMENT_FILE="${APTOS_DEVNET_DEPLOYMENT_FILE:-$DEVNET_DIR/deployment.json}"
CONFIG_FILE="$PROJECT_DIR/config/meme-v2.economics-v1.json"
REPORT_FILE=""
EVIDENCE_FILE=""
PROFILE=""
PROFILE_DIR=""
REST_URL=""
APPLY=0
REPLACE=0
CONFIRMATION=""

usage() {
  cat <<'EOF'
Validate and create a Meme V2 Economic Template on Aptos Devnet.

Usage:
  scripts/devnet-create-economic-template.sh [options]

Options:
  --config <path>       Economic Template JSON
  --deployment <path>   Devnet deployment JSON
  --env-file <path>     Safe Devnet profile environment
  --profile <name>      Existing publisher/admin Aptos CLI profile
  --profile-dir <path>  Directory containing .aptos/config.yaml
  --rest-url <url>      Aptos Devnet REST v1 endpoint
  --report <path>       Economic simulation report output
  --evidence <path>     Private-key-free deployment evidence output
  --replace             Permit replacing an existing template ID
  --apply               Submit the three guarded template transactions
  --confirm <value>     Exact confirmation printed by the dry run
  -h, --help            Show this help

The default mode is read-only. It runs the deterministic economic simulation,
checks Devnet/module/profile identity, and prints the exact --confirm value.
Write mode first stores the Launch Template disabled, then stores Graduation
parameters, and enables the Launch Template only after both transactions pass.
Global Meme creation is required to remain closed and is never enabled here.
EOF
}

while (($# > 0)); do
  case "$1" in
    --config) CONFIG_FILE="${2:?Missing value for --config}"; shift 2 ;;
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --report) REPORT_FILE="${2:?Missing value for --report}"; shift 2 ;;
    --evidence) EVIDENCE_FILE="${2:?Missing value for --evidence}"; shift 2 ;;
    --replace) REPLACE=1; shift ;;
    --apply) APPLY=1; shift ;;
    --confirm) CONFIRMATION="${2:?Missing value for --confirm}"; shift 2 ;;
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

require_file() {
  if [[ ! -f "$1" ]]; then
    echo "Required file not found: $1" >&2
    exit 1
  fi
}

address_key() {
  local value="${1#0x}"
  if ! [[ "$value" =~ ^[0-9a-fA-F]{1,64}$ ]]; then
    echo "Invalid Aptos address: $1" >&2
    return 1
  fi
  value="$(tr '[:upper:]' '[:lower:]' <<<"$value" | sed 's/^0*//')"
  printf '%s\n' "${value:-0}"
}

sha256_file() {
  shasum -a 256 "$1" | awk '{print $1}'
}

require_command curl
require_command git
require_command jq
require_command node
require_command shasum
require_file "$CONFIG_FILE"
require_file "$DEPLOYMENT_FILE"

if [[ -f "$ENV_FILE" ]]; then
  # profile.env contains public paths and addresses, never the private key.
  source "$ENV_FILE"
elif [[ -z "$PROFILE" || -z "$PROFILE_DIR" || -z "$REST_URL" ]]; then
  echo "Devnet profile environment not found: $ENV_FILE" >&2
  echo "Run ./scripts/devnet-init.sh or pass --profile, --profile-dir, and --rest-url." >&2
  exit 1
fi

PROFILE="${PROFILE:-${APTOS_DEVNET_PROFILE:-aptos-clob-swap-devnet}}"
PROFILE_DIR="${PROFILE_DIR:-${APTOS_DEVNET_PROFILE_DIR:-$DEVNET_DIR/deployer}}"
REST_URL="${REST_URL:-${APTOS_DEVNET_REST_URL:-https://api.devnet.aptoslabs.com/v1}}"
REST_URL="${REST_URL%/}"
APTOS_BIN="${APTOS_BIN:-$REPO_ROOT/target/release/aptos}"
if [[ ! -x "$APTOS_BIN" && -x "$REPO_ROOT/target/debug/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi
if [[ ! -x "$APTOS_BIN" ]]; then
  echo "Aptos CLI not found. Build it or set APTOS_BIN." >&2
  exit 1
fi
require_file "$PROFILE_DIR/.aptos/config.yaml"

template_id="$(jq -er '
  .templateId
  | select(type == "string" and test("^(0|[1-9][0-9]*)$"))
  | select((length < 20)
    or (length == 20 and . <= "18446744073709551615"))
' "$CONFIG_FILE")" || {
  echo "Economic Template templateId must be a u64 decimal string." >&2
  exit 2
}

REPORT_FILE="${REPORT_FILE:-$DEVNET_DIR/economic-template-$template_id-simulation.json}"
EVIDENCE_FILE="${EVIDENCE_FILE:-$DEVNET_DIR/economic-template-$template_id-deployment.json}"
mkdir -p "$(dirname "$REPORT_FILE")" "$(dirname "$EVIDENCE_FILE")"

echo "Step 1/6: validating the Economic Template with deterministic simulation..."
node "$PROJECT_DIR/offchain/scripts/simulate-meme-v2-economics.js" \
  --config "$CONFIG_FILE" \
  --output "$REPORT_FILE"
jq -e \
  --arg templateId "$template_id" \
  '.passed == true and .templateId == $templateId' \
  "$REPORT_FILE" >/dev/null || {
    echo "Economic simulation did not approve template $template_id." >&2
    exit 1
  }

module_address="$(jq -er '
  select(.configured == true and .network == "devnet")
  | .moduleAddress
  | select(type == "string")
' "$DEPLOYMENT_FILE")" || {
  echo "Deployment must be a configured Devnet deployment." >&2
  exit 1
}
deployment_chain_id="$(jq -er '
  .chainId | select(type == "number" and . >= 1 and . <= 255)
' "$DEPLOYMENT_FILE")"

echo "Step 2/6: checking Devnet chain, dependencies, and Meme V2 ABI..."
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
  echo "Unable to reach Aptos Devnet REST endpoint: $REST_URL" >&2
  exit 1
}
chain_id="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
APTOS_DEVNET_CHAIN_ID="${APTOS_DEVNET_CHAIN_ID:-$deployment_chain_id}"
resolve_devnet_chain_id "$REST_URL" "$chain_id"
if [[ "$DEVNET_CHAIN_ID" != "$deployment_chain_id" ]]; then
  echo "Deployment chain ID $deployment_chain_id does not match Devnet $DEVNET_CHAIN_ID." >&2
  exit 1
fi
node "$PROJECT_DIR/offchain/scripts/check-network-deps.js" --url "$REST_URL"

curl_args=(-fsS --max-time 15)
if [[ -n "${NODE_API_KEY:-}" ]]; then
  curl_args+=(-H "Authorization: Bearer $NODE_API_KEY")
fi
module_abi="$(curl "${curl_args[@]}" \
  "$REST_URL/accounts/$module_address/module/meme_config")" || {
  echo "meme_config is not published at $module_address." >&2
  echo "Publish the latest combined package before creating an Economic Template." >&2
  exit 1
}
jq -e '
  [.abi.exposed_functions[].name] as $functions
  | ($functions | index("set_template")) != null
  and ($functions | index("set_graduation_template")) != null
  and ($functions | index("template_exists")) != null
  and ($functions | index("graduation_template_exists")) != null
' <<<"$module_abi" >/dev/null || {
  echo "The deployed meme_config ABI does not support Economic Templates." >&2
  exit 1
}

view_call() {
  local function_id="$1"
  local arguments="${2:-[]}"
  local payload
  payload="$(jq -nc \
    --arg function "$function_id" \
    --argjson arguments "$arguments" \
    '{function: $function, type_arguments: [], arguments: $arguments}')"
  curl "${curl_args[@]}" -X POST "$REST_URL/view" \
    -H "Content-Type: application/json" \
    -d "$payload"
}

view_bool() {
  local function_id="$1"
  local arguments="${2:-[]}"
  view_call "$function_id" "$arguments" | jq -er '
    .[0]
    | if . == true or . == "true" then "true"
      elif . == false or . == "false" then "false"
      else error("view did not return a boolean")
      end
  '
}

if [[ "$(view_bool "$module_address::meme_config::initialized")" != "true" \
  || "$(view_bool "$module_address::meme_config::templates_initialized")" != "true" \
  || "$(view_bool "$module_address::meme_config::graduation_templates_initialized")" != "true" ]]; then
  echo "Meme V2 template registries are not initialized." >&2
  exit 1
fi
creation_enabled="$(view_bool "$module_address::meme_config::creation_enabled")"
if [[ "$creation_enabled" != "false" ]]; then
  echo "Global Meme creation must be closed before changing Economic Templates." >&2
  exit 1
fi

echo "Step 3/6: checking publisher/admin profile identity..."
profile_json="$(cd "$PROFILE_DIR" && "$APTOS_BIN" config show-profiles --profile "$PROFILE")"
profile_address="$(jq -r --arg profile "$PROFILE" '.Result[$profile].account // empty' \
  <<<"$profile_json")"
has_private_key="$(jq -r --arg profile "$PROFILE" \
  '.Result[$profile].has_private_key // false' <<<"$profile_json")"
if [[ -z "$profile_address" || "$has_private_key" != "true" ]]; then
  echo "Profile $PROFILE must contain an account and private key." >&2
  exit 1
fi
profile_address="0x${profile_address#0x}"
if [[ "$(address_key "$profile_address")" != "$(address_key "$module_address")" ]]; then
  echo "Profile account $profile_address is not the package admin $module_address." >&2
  exit 1
fi
apt_balance="$(curl "${curl_args[@]}" \
  "$REST_URL/accounts/$profile_address/balance/0x1::aptos_coin::AptosCoin" \
  2>/dev/null || printf '0')"
if ! [[ "$apt_balance" =~ ^[0-9]+$ ]] || [[ "$apt_balance" == "0" ]]; then
  echo "Publisher/admin $profile_address has no Devnet APT for gas." >&2
  exit 1
fi

template_arguments="$(jq -nc --arg id "$template_id" '[$id]')"
launch_exists="$(view_bool \
  "$module_address::meme_config::template_exists" "$template_arguments")"
graduation_exists="$(view_bool \
  "$module_address::meme_config::graduation_template_exists" "$template_arguments")"
if [[ ("$launch_exists" == "true" || "$graduation_exists" == "true") \
  && "$REPLACE" != "1" ]]; then
  echo "Economic Template $template_id already exists or is partially present." >&2
  echo "Review the current on-chain values, then rerun with --replace." >&2
  exit 1
fi

action="create-economic-template"
if [[ "$launch_exists" == "true" || "$graduation_exists" == "true" ]]; then
  action="replace-economic-template"
fi
required_confirmation="$action:$template_id"

echo "Step 4/6: Economic Template change preview..."
jq '{
  policy,
  templateId,
  launch,
  graduation
}' "$CONFIG_FILE"
echo "  Module address: $module_address"
echo "  Chain ID: $DEVNET_CHAIN_ID"
echo "  Publisher/admin: $profile_address"
echo "  Existing launch template: $launch_exists"
echo "  Existing graduation template: $graduation_exists"
echo "  Global creation enabled: $creation_enabled"
echo "  Simulation report: $REPORT_FILE"

if [[ "$APPLY" != "1" ]]; then
  echo "Dry run passed; no transaction was submitted."
  echo "Re-run with --apply --confirm '$required_confirmation'$([[ "$REPLACE" == "1" ]] && echo ' --replace')"
  exit 0
fi
if [[ "$CONFIRMATION" != "$required_confirmation" ]]; then
  echo "Confirmation mismatch. Required: $required_confirmation" >&2
  exit 2
fi

launch_enabled="$(jq -r '.launch.enabled' "$CONFIG_FILE")"
if [[ "$launch_enabled" != "true" ]]; then
  echo "Economic Template launch.enabled must equal true." >&2
  exit 2
fi
fixed_supply="$(jq -r '.launch.fixedSupply' "$CONFIG_FILE")"
decimals="$(jq -r '.launch.decimals' "$CONFIG_FILE")"
virtual_apt_reserve="$(jq -r '.launch.virtualAptReserve' "$CONFIG_FILE")"
graduation_apt_threshold="$(jq -r '.launch.graduationAptThreshold' "$CONFIG_FILE")"
curve_fee_bps="$(jq -r '.launch.curveFeeBps' "$CONFIG_FILE")"
creator_fee_share_bps="$(jq -r '.launch.creatorFeeShareBps' "$CONFIG_FILE")"
price_scale="$(jq -r '.graduation.priceScale' "$CONFIG_FILE")"
size_scale="$(jq -r '.graduation.sizeScale' "$CONFIG_FILE")"
tick_size="$(jq -r '.graduation.tickSize' "$CONFIG_FILE")"
lot_size="$(jq -r '.graduation.lotSize' "$CONFIG_FILE")"
taker_fee_bps="$(jq -r '.graduation.takerFeeBps' "$CONFIG_FILE")"
liquidity_bps="$(jq -r '.graduation.liquidityBps' "$CONFIG_FILE")"
order_step_bps="$(jq -r '.graduation.orderStepBps' "$CONFIG_FILE")"
order_count_per_side="$(jq -r '.graduation.orderCountPerSide' "$CONFIG_FILE")"

TRANSACTIONS='[]'
run_entry() {
  local step="$1"
  local function_id="$2"
  shift 2
  local command output transaction_hash
  command=(
    "$APTOS_BIN" move run
    --function-id "$function_id"
    --profile "$PROFILE"
    --url "$REST_URL"
    --expiration-secs 120
    --connection-timeout-secs 120
    --assume-yes
  )
  if (($# > 0)); then command+=(--args "$@"); fi
  output="$(cd "$PROFILE_DIR" && "${command[@]}")"
  transaction_hash="$(jq -r '.Result.transaction_hash // .transaction_hash // empty' \
    <<<"$output")"
  if [[ -z "$transaction_hash" ]]; then
    echo "Unable to extract transaction hash for $function_id." >&2
    echo "$output" >&2
    exit 1
  fi
  TRANSACTIONS="$(jq -c \
    --arg step "$step" \
    --arg function "$function_id" \
    --arg hash "$transaction_hash" \
    '. + [{step: $step, function: $function, transactionHash: $hash}]' \
    <<<"$TRANSACTIONS")"
  echo "Committed $step: $transaction_hash"
}

echo "Step 5/6: submitting the guarded Economic Template update..."
run_entry "store-launch-disabled" "$module_address::meme_config::set_template" \
  "u64:$template_id" "bool:false" "u64:$fixed_supply" \
  "u8:$decimals" "u64:$virtual_apt_reserve" \
  "u64:$graduation_apt_threshold" "u64:$curve_fee_bps" \
  "u64:$creator_fee_share_bps"
run_entry "store-graduation" "$module_address::meme_config::set_graduation_template" \
  "u64:$template_id" "u64:$price_scale" "u64:$size_scale" \
  "u64:$tick_size" "u64:$lot_size" "u64:$taker_fee_bps" \
  "u64:$liquidity_bps" "u64:$order_step_bps" \
  "u64:$order_count_per_side"
run_entry "enable-launch" "$module_address::meme_config::set_template" \
  "u64:$template_id" "bool:true" "u64:$fixed_supply" \
  "u8:$decimals" "u64:$virtual_apt_reserve" \
  "u64:$graduation_apt_threshold" "u64:$curve_fee_bps" \
  "u64:$creator_fee_share_bps"

echo "Step 6/6: verifying exact on-chain Economic Template values..."
node "$PROJECT_DIR/offchain/scripts/check-meme-v2-deployment.js" \
  --url "$REST_URL" \
  --module-address "$module_address" \
  --chain-id "$DEVNET_CHAIN_ID" \
  --template-config "$CONFIG_FILE"

config_hash="$(sha256_file "$CONFIG_FILE")"
report_hash="$(sha256_file "$REPORT_FILE")"
evidence_tmp="$EVIDENCE_FILE.tmp"
jq -n \
  --arg generatedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg gitCommit "$(git -C "$PROJECT_DIR" rev-parse HEAD)" \
  --arg moduleAddress "$module_address" \
  --arg profile "$PROFILE" \
  --arg adminAddress "$profile_address" \
  --arg templateId "$template_id" \
  --arg configFile "$(basename "$CONFIG_FILE")" \
  --arg configSha256 "$config_hash" \
  --arg simulationReport "$(basename "$REPORT_FILE")" \
  --arg simulationReportSha256 "$report_hash" \
  --argjson chainId "$DEVNET_CHAIN_ID" \
  --argjson replaced "$([[ "$action" == "replace-economic-template" ]] && echo true || echo false)" \
  --argjson transactions "$TRANSACTIONS" \
  '{
    schemaVersion: 1,
    generatedAt: $generatedAt,
    gitCommit: $gitCommit,
    network: "devnet",
    chainId: $chainId,
    moduleAddress: $moduleAddress,
    profile: $profile,
    adminAddress: $adminAddress,
    templateId: $templateId,
    replaced: $replaced,
    globalCreationEnabled: false,
    config: {
      file: $configFile,
      sha256: $configSha256
    },
    simulation: {
      file: $simulationReport,
      sha256: $simulationReportSha256,
      passed: true
    },
    transactions: $transactions,
    verified: true
  }' >"$evidence_tmp"
mv "$evidence_tmp" "$EVIDENCE_FILE"

echo "Devnet Economic Template $template_id is ready."
echo "  Evidence: $EVIDENCE_FILE"
echo "  Global Meme creation remains closed."
