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
EVIDENCE_FILE=""
PROFILE=""
PROFILE_DIR=""
REST_URL=""
TEMPLATE_ID="1"
APPLY=0
CONFIRMATION=""

usage() {
  cat <<'EOF'
Validate a deployed Meme V2 runtime and enable global Meme creation on Devnet.

Usage:
  scripts/devnet-enable-meme-creation.sh [options]

Options:
  --deployment <path>   Devnet deployment JSON
  --env-file <path>     Safe Devnet profile environment
  --profile <name>      Existing publisher/admin Aptos CLI profile
  --profile-dir <path>  Directory containing .aptos/config.yaml
  --rest-url <url>      Aptos Devnet REST v1 endpoint
  --template-id <u64>   Enabled Economic Template required for admission (default: 1)
  --evidence <path>     Private-key-free enablement evidence output
  --apply               Submit set_creation_enabled(true)
  --confirm <value>     Exact confirmation printed by the dry run
  -h, --help            Show this help

The default mode is read-only. It verifies the exact Devnet deployment,
Economic Template, Graduation Template, Controller Adapter authorization,
administrator identity, and gas balance before printing the required
confirmation. Write mode enables only the global Meme creation switch.
EOF
}

while (($# > 0)); do
  case "$1" in
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --template-id) TEMPLATE_ID="${2:?Missing value for --template-id}"; shift 2 ;;
    --evidence) EVIDENCE_FILE="${2:?Missing value for --evidence}"; shift 2 ;;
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

require_command curl
require_command jq
require_file "$DEPLOYMENT_FILE"

if ! [[ "$TEMPLATE_ID" =~ ^(0|[1-9][0-9]*)$ ]] \
  || ((${#TEMPLATE_ID} > 20)) \
  || ((${#TEMPLATE_ID} == 20)) \
    && [[ "$TEMPLATE_ID" > "18446744073709551615" ]]; then
  echo "--template-id must be a u64 decimal integer." >&2
  exit 2
fi

if [[ -f "$ENV_FILE" ]]; then
  # profile.env contains public paths and addresses, never the private key.
  source "$ENV_FILE"
elif [[ -z "$PROFILE" || -z "$PROFILE_DIR" || -z "$REST_URL" ]]; then
  echo "Devnet profile environment not found: $ENV_FILE" >&2
  echo "Pass --profile, --profile-dir, and --rest-url from the deployment environment." >&2
  exit 1
fi

deployment_rest_url="$(jq -er '.restUrl | select(type == "string" and length > 0)' \
  "$DEPLOYMENT_FILE")"
PROFILE="${PROFILE:-${APTOS_DEVNET_PROFILE:-aptos-clob-swap-devnet}}"
PROFILE_DIR="${PROFILE_DIR:-${APTOS_DEVNET_PROFILE_DIR:-$DEVNET_DIR/deployer}}"
REST_URL="${REST_URL:-${APTOS_DEVNET_REST_URL:-$deployment_rest_url}}"
REST_URL="${REST_URL%/}"
EVIDENCE_FILE="${EVIDENCE_FILE:-$DEVNET_DIR/meme-creation-enabled.json}"
APTOS_BIN="${APTOS_BIN:-$REPO_ROOT/target/release/aptos}"
if [[ ! -x "$APTOS_BIN" && -x "$REPO_ROOT/target/debug/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi
if [[ ! -x "$APTOS_BIN" ]]; then
  echo "Aptos CLI not found. Build it or set APTOS_BIN." >&2
  exit 1
fi
require_file "$PROFILE_DIR/.aptos/config.yaml"

module_address="$(jq -er '
  select(.configured == true and .network == "devnet")
  | .moduleAddress
  | select(type == "string")
' "$DEPLOYMENT_FILE")" || {
  echo "Deployment must be a configured Devnet deployment." >&2
  exit 1
}
address_key "$module_address" >/dev/null
deployment_chain_id="$(jq -er '
  .chainId | select(type == "number" and . >= 1 and . <= 255)
' "$DEPLOYMENT_FILE")"

echo "Step 1/5: checking the exact Devnet chain and Meme V2 ABI..."
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
  echo "Unable to reach Aptos Devnet REST endpoint: $REST_URL" >&2
  exit 1
}
chain_id="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
APTOS_DEVNET_CHAIN_ID="${APTOS_DEVNET_CHAIN_ID:-$deployment_chain_id}"
resolve_devnet_chain_id "$REST_URL" "$chain_id"
if [[ "$DEVNET_CHAIN_ID" != "$deployment_chain_id" ]]; then
  echo "Deployment chain ID $deployment_chain_id does not match Devnet $DEVNET_CHAIN_ID." >&2
  echo "Use the deployment.json produced for the currently running Devnet deployment." >&2
  exit 1
fi

curl_args=(-fsS --max-time 15)
if [[ -n "${NODE_API_KEY:-}" ]]; then
  curl_args+=(-H "Authorization: Bearer $NODE_API_KEY")
fi

config_abi="$(curl "${curl_args[@]}" \
  "$REST_URL/accounts/$module_address/module/meme_config")" || {
  echo "meme_config is not published at $module_address." >&2
  exit 1
}
jq -e '
  [.abi.exposed_functions[].name] as $functions
  | ($functions | index("set_creation_enabled")) != null
  and ($functions | index("creation_enabled")) != null
  and ($functions | index("template_enabled")) != null
  and ($functions | index("graduation_template_exists")) != null
  and ($functions | index("controller_address")) != null
' <<<"$config_abi" >/dev/null || {
  echo "The deployed meme_config ABI does not support guarded creation enablement." >&2
  exit 1
}

adapter_abi="$(curl "${curl_args[@]}" \
  "$REST_URL/accounts/$module_address/module/meme_market_adapter")" || {
  echo "meme_market_adapter is not published at $module_address." >&2
  exit 1
}
jq -e '
  [.abi.exposed_functions[].name]
  | index("is_integrator_authorized") != null
' <<<"$adapter_abi" >/dev/null || {
  echo "The deployed meme_market_adapter ABI cannot verify Controller authorization." >&2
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

echo "Step 2/5: checking Economic Template and graduation readiness..."
template_arguments="$(jq -nc --arg id "$TEMPLATE_ID" '[$id]')"
if [[ "$(view_bool "$module_address::meme_config::initialized")" != "true" \
  || "$(view_bool "$module_address::meme_config::templates_initialized")" != "true" \
  || "$(view_bool "$module_address::meme_config::graduation_templates_initialized")" != "true" \
  || "$(view_bool "$module_address::meme_registry::initialized")" != "true" \
  || "$(view_bool "$module_address::meme_market_adapter::initialized")" != "true" ]]; then
  echo "Meme V2 runtime is not fully initialized." >&2
  exit 1
fi
if [[ "$(view_bool \
  "$module_address::meme_config::template_enabled" "$template_arguments")" != "true" ]]; then
  echo "Economic Template $TEMPLATE_ID does not exist or is disabled." >&2
  exit 1
fi
if [[ "$(view_bool \
  "$module_address::meme_config::graduation_template_exists" \
  "$template_arguments")" != "true" ]]; then
  echo "Graduation Template $TEMPLATE_ID does not exist." >&2
  exit 1
fi
controller_address="$(view_call \
  "$module_address::meme_config::controller_address" | jq -er '.[0]')"
address_key "$controller_address" >/dev/null
controller_arguments="$(jq -nc --arg controller "$controller_address" '[$controller]')"
if [[ "$(view_bool \
  "$module_address::meme_market_adapter::is_integrator_authorized" \
  "$controller_arguments")" != "true" ]]; then
  echo "Meme Controller $controller_address is not authorized by the CLOB Adapter." >&2
  echo "Refusing to open creation because a launch could not graduate safely." >&2
  exit 1
fi
creation_enabled="$(view_bool "$module_address::meme_config::creation_enabled")"

echo "Step 3/5: checking publisher/admin profile identity..."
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
  echo "Profile account $profile_address is not the Meme admin $module_address." >&2
  echo "For a multisig deployment, use scripts/multisig-build-payload.sh set-creation." >&2
  exit 1
fi
apt_balance="$(curl "${curl_args[@]}" \
  "$REST_URL/accounts/$profile_address/balance/0x1::aptos_coin::AptosCoin" \
  2>/dev/null || printf '0')"
if ! [[ "$apt_balance" =~ ^[0-9]+$ ]] || [[ "$apt_balance" == "0" ]]; then
  echo "Publisher/admin $profile_address has no Devnet APT for gas." >&2
  exit 1
fi

required_confirmation="enable-meme-creation:$TEMPLATE_ID"
echo "Step 4/5: Meme creation enablement preview..."
echo "  Module address: $module_address"
echo "  Chain ID: $DEVNET_CHAIN_ID"
echo "  Publisher/admin: $profile_address"
echo "  Economic Template: $TEMPLATE_ID (enabled)"
echo "  Graduation Template: $TEMPLATE_ID (ready)"
echo "  Controller: $controller_address (authorized)"
echo "  Global creation enabled: $creation_enabled"

if [[ "$creation_enabled" == "true" ]]; then
  echo "Global Meme creation is already enabled; no transaction is required."
  exit 0
fi
if [[ "$APPLY" != "1" ]]; then
  echo "Dry run passed; no transaction was submitted."
  echo "Re-run with --apply --confirm '$required_confirmation'"
  exit 0
fi
if [[ "$CONFIRMATION" != "$required_confirmation" ]]; then
  echo "Confirmation mismatch. Required: $required_confirmation" >&2
  exit 2
fi

echo "Step 5/5: enabling global Meme creation..."
output="$(
  cd "$PROFILE_DIR"
  "$APTOS_BIN" move run \
    --function-id "$module_address::meme_config::set_creation_enabled" \
    --profile "$PROFILE" \
    --url "$REST_URL" \
    --expiration-secs 120 \
    --connection-timeout-secs 120 \
    --assume-yes \
    --args "bool:true"
)"
transaction_hash="$(jq -r '.Result.transaction_hash // .transaction_hash // empty' \
  <<<"$output")"
if [[ -z "$transaction_hash" ]]; then
  echo "Unable to extract the set_creation_enabled transaction hash." >&2
  echo "$output" >&2
  exit 1
fi
if [[ "$(view_bool "$module_address::meme_config::creation_enabled")" != "true" ]]; then
  echo "Transaction committed but global Meme creation is still disabled." >&2
  exit 1
fi

mkdir -p "$(dirname "$EVIDENCE_FILE")"
evidence_tmp="$EVIDENCE_FILE.tmp"
jq -n \
  --arg generatedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg moduleAddress "$module_address" \
  --arg adminAddress "$profile_address" \
  --arg controllerAddress "$controller_address" \
  --arg templateId "$TEMPLATE_ID" \
  --arg transactionHash "$transaction_hash" \
  --argjson chainId "$DEVNET_CHAIN_ID" \
  '{
    schemaVersion: 1,
    generatedAt: $generatedAt,
    network: "devnet",
    chainId: $chainId,
    moduleAddress: $moduleAddress,
    adminAddress: $adminAddress,
    templateId: $templateId,
    controllerAddress: $controllerAddress,
    checks: {
      economicTemplateEnabled: true,
      graduationTemplateExists: true,
      controllerAuthorized: true
    },
    creationEnabled: true,
    transactionHash: $transactionHash,
    verified: true
  }' >"$evidence_tmp"
mv "$evidence_tmp" "$EVIDENCE_FILE"

echo "Global Meme creation is enabled."
echo "  Transaction: $transaction_hash"
echo "  Evidence: $EVIDENCE_FILE"
