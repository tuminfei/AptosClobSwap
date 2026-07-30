#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLOB_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$CLOB_DIR/../.." && pwd)"

NETWORK="local"
REST_URL=""
CLOB_PROFILE=""
CLOB_PROFILE_DIR=""
CONFIG_FILE=""
DEPLOYMENT_FILE=""
EXPECTED_CHAIN_ID=""
ENABLE_CREATION=0
CHECK_ONLY=0
SKIP_TESTS=0
SKIP_PUBLISH=0
CANARY=0
SKIP_AUDIT=0
AUDIT_MANIFEST_FILE="$CLOB_DIR/.audit/meme-v2-security-manifest.json"
AUDIT_ATTESTATION_FILE="$CLOB_DIR/.release/meme-v2-audit-attestation.json"
AUDIT_FINDINGS_FILE="$CLOB_DIR/.release/meme-v2-audit-findings.json"
AUDIT_HANDOFF_ROOT="$CLOB_DIR/.audit/handoff"

if [[ -n "${APTOS_BIN:-}" ]]; then
  APTOS_BIN="$APTOS_BIN"
elif [[ -x "$REPO_ROOT/target/release/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/release/aptos"
else
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi

usage() {
  cat <<'EOF'
Publish, initialize, authorize, and gate Meme Launch V2.

Usage:
  scripts/meme-v2-deploy.sh --config <json> [options]
  scripts/meme-v2-deploy.sh --check-only --clob-address <address> [options]

Options:
  --network <local|devnet>   Select default endpoint/profile paths
  --config <path>            Explicit launch/graduation template JSON
  --profile <name>           Package publisher/admin profile
  --profile-dir <path>       Package publisher profile directory
  --clob-profile <name>      Alias for --profile
  --clob-profile-dir <path>  Alias for --profile-dir
  --rest-url <url>           Aptos REST v1 endpoint
  --chain-id <number>        Require an exact chain ID
  --deployment <path>        Output public deployment JSON
  --enable-creation          Enable creation only after every gate passes
  --canary                  Enforce the restricted Devnet canary policy
  --skip-audit              DANGER: skip audit admission for a Devnet canary
  --audit-manifest <path>   Clean Move audit manifest for canary admission
  --audit-attestation <p>   Independent audit attestation for canary admission
  --audit-findings <path>   Final itemized audit findings register
  --audit-handoff-root <p>  Root containing verified frozen audit handoffs
  --skip-tests               Compile without running Move tests
  --skip-publish             Initialize an already-published combined package
  --check-only               Submit no transactions; verify an existing deployment
  --clob-address <address>   Required with --check-only
  --meme-address <address>   Legacy alias; must equal --clob-address
  --controller-address <a>   Expected Controller address in check-only mode
  -h, --help                 Show this help

The CLOB and Meme modules are one Move package at one address. Localnet and
Devnet both reuse the existing CLOB publisher profile; no second Meme key or
profile is created.

All u64/u8 values in the config must be decimal strings to avoid JSON precision
loss. Production values have no implicit defaults.
EOF
}

CLOB_ADDRESS=""
MEME_ADDRESS=""
CONTROLLER_ADDRESS=""
while (($# > 0)); do
  case "$1" in
    --network) NETWORK="${2:?Missing value for --network}"; shift 2 ;;
    --config) CONFIG_FILE="${2:?Missing value for --config}"; shift 2 ;;
    --profile) CLOB_PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) CLOB_PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --clob-profile) CLOB_PROFILE="${2:?Missing value for --clob-profile}"; shift 2 ;;
    --clob-profile-dir) CLOB_PROFILE_DIR="${2:?Missing value for --clob-profile-dir}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --chain-id) EXPECTED_CHAIN_ID="${2:?Missing value for --chain-id}"; shift 2 ;;
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --enable-creation) ENABLE_CREATION=1; shift ;;
    --canary) CANARY=1; shift ;;
    --skip-audit) SKIP_AUDIT=1; shift ;;
    --audit-manifest) AUDIT_MANIFEST_FILE="${2:?Missing value for --audit-manifest}"; shift 2 ;;
    --audit-attestation) AUDIT_ATTESTATION_FILE="${2:?Missing value for --audit-attestation}"; shift 2 ;;
    --audit-findings) AUDIT_FINDINGS_FILE="${2:?Missing value for --audit-findings}"; shift 2 ;;
    --audit-handoff-root) AUDIT_HANDOFF_ROOT="${2:?Missing value for --audit-handoff-root}"; shift 2 ;;
    --skip-tests) SKIP_TESTS=1; shift ;;
    --skip-publish) SKIP_PUBLISH=1; shift ;;
    --check-only) CHECK_ONLY=1; shift ;;
    --clob-address) CLOB_ADDRESS="${2:?Missing value for --clob-address}"; shift 2 ;;
    --meme-address) MEME_ADDRESS="${2:?Missing value for --meme-address}"; shift 2 ;;
    --controller-address) CONTROLLER_ADDRESS="${2:?Missing value for --controller-address}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$NETWORK" in
  local)
    REST_URL="${REST_URL:-${APTOS_LOCAL_REST_URL:-http://127.0.0.1:8080/v1}}"
    CLOB_PROFILE="${CLOB_PROFILE:-${APTOS_LOCAL_PROFILE:-local-deployer}}"
    CLOB_PROFILE_DIR="${CLOB_PROFILE_DIR:-${APTOS_LOCALNET_DIR:-$CLOB_DIR/.localnet}/deployer}"
    DEPLOYMENT_FILE="${DEPLOYMENT_FILE:-${APTOS_LOCALNET_DIR:-$CLOB_DIR/.localnet}/meme-v2-deployment.json}"
    ;;
  devnet)
    REST_URL="${REST_URL:-${APTOS_DEVNET_REST_URL:-https://api.devnet.aptoslabs.com/v1}}"
    CLOB_PROFILE="${CLOB_PROFILE:-${APTOS_DEVNET_PROFILE:-aptos-clob-swap-devnet}}"
    CLOB_PROFILE_DIR="${CLOB_PROFILE_DIR:-${APTOS_DEVNET_PROFILE_DIR:-$CLOB_DIR/.devnet/deployer}}"
    DEPLOYMENT_FILE="${DEPLOYMENT_FILE:-${APTOS_DEVNET_DEPLOYMENT_FILE:-$CLOB_DIR/.devnet/meme-v2-deployment.json}}"
    EXPECTED_CHAIN_ID="${EXPECTED_CHAIN_ID:-${APTOS_DEVNET_CHAIN_ID:-}}"
    ;;
  *)
    echo "Unsupported network: $NETWORK" >&2
    exit 2
    ;;
esac
REST_URL="${REST_URL%/}"

if [[ "$SKIP_AUDIT" == "1" && ("$NETWORK" != "devnet" || "$CANARY" != "1") ]]; then
  echo "--skip-audit is supported only with --network devnet --canary." >&2
  exit 2
fi
if [[ "$SKIP_AUDIT" == "1" && "$CHECK_ONLY" == "1" ]]; then
  echo "--skip-audit is not applicable with --check-only." >&2
  exit 2
fi

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

require_command curl
require_command jq
require_command node

CANARY_POLICY=""
CANARY_CONFIG_SHA256=""
if [[ "$CANARY" == "1" ]]; then
  if [[ "$NETWORK" != "devnet" ]]; then
    echo "--canary is supported only with --network devnet." >&2
    exit 2
  fi
  if [[ -z "$CONFIG_FILE" || ! -f "$CONFIG_FILE" ]]; then
    echo "--canary requires a readable --config JSON file." >&2
    exit 2
  fi
  canary_report="$(node \
    "$CLOB_DIR/offchain/scripts/check-meme-v2-canary-config.js" \
    --config "$CONFIG_FILE" --json)"
  CANARY_POLICY="$(jq -r '.policy' <<<"$canary_report")"
  CANARY_CONFIG_SHA256="$(jq -r '.configSha256' <<<"$canary_report")"
  if [[ "$CHECK_ONLY" == "0" && "$SKIP_AUDIT" == "1" ]]; then
    echo "WARNING: initializing an unaudited Devnet Meme canary (--skip-audit)." >&2
  elif [[ "$CHECK_ONLY" == "0" ]]; then
    admission_command=(
      node "$CLOB_DIR/offchain/scripts/check-meme-v2-canary-admission.js"
      --project-dir "$CLOB_DIR"
      --audit-manifest "$AUDIT_MANIFEST_FILE"
      --audit-attestation "$AUDIT_ATTESTATION_FILE"
      --audit-findings "$AUDIT_FINDINGS_FILE"
      --audit-handoff-root "$AUDIT_HANDOFF_ROOT"
      --canary-config "$CONFIG_FILE"
      --json
    )
    if ! admission_report="$("${admission_command[@]}")"; then
      if [[ -n "$admission_report" ]]; then
        printf '%s\n' "$admission_report" >&2
      fi
      echo "Devnet canary admission failed before network or signer access." >&2
      exit 1
    fi
    CANARY_POLICY="$(jq -r '.canaryPolicy' <<<"$admission_report")"
    CANARY_CONFIG_SHA256="$(jq -r '.canaryConfigSha256' <<<"$admission_report")"
  fi
fi

gate_command=(
  node "$CLOB_DIR/offchain/scripts/check-meme-v2-deployment.js"
  --url "$REST_URL"
)
if [[ -n "$EXPECTED_CHAIN_ID" ]]; then
  gate_command+=(--chain-id "$EXPECTED_CHAIN_ID")
fi

if [[ "$CHECK_ONLY" == "1" ]]; then
  if [[ -z "$CLOB_ADDRESS" ]]; then
    echo "--check-only requires --clob-address." >&2
    exit 2
  fi
  MEME_ADDRESS="${MEME_ADDRESS:-$CLOB_ADDRESS}"
  if [[ "$MEME_ADDRESS" != "$CLOB_ADDRESS" ]]; then
    echo "Single-package deployment requires identical CLOB and Meme addresses." >&2
    exit 2
  fi
  gate_command+=(--module-address "$CLOB_ADDRESS")
  if [[ -n "$CONTROLLER_ADDRESS" ]]; then
    gate_command+=(--controller-address "$CONTROLLER_ADDRESS")
  fi
  if [[ -n "$CONFIG_FILE" ]]; then
    if [[ ! -f "$CONFIG_FILE" ]]; then
      echo "Config file not found: $CONFIG_FILE" >&2
      exit 2
    fi
    template_id="$(jq -er '
      .templateId
      | select(type == "string" and test("^(0|[1-9][0-9]*)$"))
      | select((length < 20)
        or (length == 20 and . <= "18446744073709551615"))
    ' "$CONFIG_FILE")" || {
      echo "Config templateId must be a u64 decimal string." >&2
      exit 2
    }
    gate_command+=(--template-config "$CONFIG_FILE")
  fi
  if [[ "$ENABLE_CREATION" == "1" ]]; then
    gate_command+=(--creation-enabled)
  fi
  "${gate_command[@]}"
  exit 0
fi

if [[ -z "$CONFIG_FILE" || ! -f "$CONFIG_FILE" ]]; then
  echo "A readable --config JSON file is required for deployment." >&2
  exit 2
fi

config_is_valid='
  def decimal: type == "string" and test("^(0|[1-9][0-9]*)$");
  def uint64:
    decimal
    and ((length < 20)
      or (length == 20 and . <= "18446744073709551615"));
  def positive: uint64 and . != "0";
  (.templateId | uint64)
  and (.launch.enabled == true)
  and (.launch.fixedSupply | positive)
  and (.launch.decimals | decimal and (tonumber <= 18))
  and (.launch.virtualAptReserve | positive)
  and (.launch.graduationAptThreshold | positive)
  and (.launch.curveFeeBps | decimal and (tonumber <= 1000))
  and (.launch.creatorFeeShareBps | decimal and (tonumber <= 10000))
  and (.graduation.priceScale | positive)
  and (.graduation.sizeScale | positive)
  and (.graduation.tickSize | positive)
  and (.graduation.lotSize | positive)
  and (.graduation.takerFeeBps | decimal and (tonumber <= 1000))
  and (.graduation.liquidityBps | decimal and (tonumber > 0 and tonumber <= 10000))
  and (.graduation.orderStepBps | decimal and (tonumber > 0))
  and (.graduation.orderCountPerSide
    | decimal and (tonumber > 0 and tonumber <= 4))
  and ((.graduation.orderStepBps | tonumber)
    < (10000 / (.graduation.orderCountPerSide | tonumber)))
'
if ! jq -e "$config_is_valid" "$CONFIG_FILE" >/dev/null; then
  echo "Invalid Meme V2 config. Use decimal strings and satisfy on-chain bounds." >&2
  exit 2
fi

if [[ ! -x "$APTOS_BIN" ]]; then
  echo "Building Aptos CLI..."
  (cd "$REPO_ROOT" && cargo build -p aptos)
fi
if [[ ! -f "$CLOB_PROFILE_DIR/.aptos/config.yaml" ]]; then
  echo "Package profile config not found: $CLOB_PROFILE_DIR/.aptos/config.yaml" >&2
  echo "Run the existing Localnet/Devnet CLOB deployment first." >&2
  exit 1
fi

profile_address() {
  local profile_dir="$1"
  local profile="$2"
  local profile_json
  local address
  local has_private_key
  profile_json="$(cd "$profile_dir" && "$APTOS_BIN" config show-profiles --profile "$profile")"
  address="$(jq -r --arg profile "$profile" '.Result[$profile].account // empty' <<<"$profile_json")"
  has_private_key="$(jq -r --arg profile "$profile" '.Result[$profile].has_private_key // false' <<<"$profile_json")"
  if [[ -z "$address" || "$has_private_key" != "true" ]]; then
    echo "Profile $profile must contain an account and private key." >&2
    return 1
  fi
  echo "0x${address#0x}"
}

CLOB_ADDRESS="$(profile_address "$CLOB_PROFILE_DIR" "$CLOB_PROFILE")"
MEME_ADDRESS="$CLOB_ADDRESS"

ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
  echo "Unable to reach Aptos REST endpoint: $REST_URL" >&2
  exit 1
}
chain_id="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
if [[ -n "$EXPECTED_CHAIN_ID" && "$chain_id" != "$EXPECTED_CHAIN_ID" ]]; then
  echo "Network mismatch: expected chain ID $EXPECTED_CHAIN_ID, received $chain_id." >&2
  exit 1
fi
node "$CLOB_DIR/offchain/scripts/check-network-deps.js" --url "$REST_URL"

require_gas_balance() {
  local label="$1"
  local address="$2"
  local balance
  balance="$(curl -fsS --max-time 15 \
    "$REST_URL/accounts/$address/balance/0x1::aptos_coin::AptosCoin" \
    2>/dev/null || printf '0')"
  if ! [[ "$balance" =~ ^[0-9]+$ ]] || [[ "$balance" == "0" ]]; then
    echo "$label publisher $address has no APT for deployment gas." >&2
    exit 1
  fi
}
require_gas_balance "Package" "$CLOB_ADDRESS"

named_addresses="aptos_clob_swap=$CLOB_ADDRESS,aptos_meme_launch_v2=$CLOB_ADDRESS"
if [[ "$SKIP_PUBLISH" == "0" ]]; then
  echo "Compiling the combined Aptos CLOB Swap package..."
  "$APTOS_BIN" move compile \
    --package-dir "$CLOB_DIR" \
    --named-addresses "$named_addresses" \
    --skip-fetch-latest-git-deps
  if [[ "$SKIP_TESTS" == "0" ]]; then
    "$APTOS_BIN" move test \
      --package-dir "$CLOB_DIR" \
      --named-addresses "$named_addresses" \
      --skip-fetch-latest-git-deps
  fi
fi

publish_package() {
  local package_dir="$1"
  local addresses="$2"
  local profile_dir="$3"
  local profile="$4"
  (
    cd "$profile_dir"
    "$APTOS_BIN" move publish \
      --package-dir "$package_dir" \
      --named-addresses "$addresses" \
      --profile "$profile" \
      --url "$REST_URL" \
      --included-artifacts none \
      --skip-fetch-latest-git-deps \
      --expiration-secs 120 \
      --connection-timeout-secs 120 \
      --assume-yes
  )
}

if [[ "$SKIP_PUBLISH" == "0" ]]; then
  echo "Publishing/upgrading the combined CLOB and Meme V2 package..."
  publish_package \
    "$CLOB_DIR" "$named_addresses" \
    "$CLOB_PROFILE_DIR" "$CLOB_PROFILE"
else
  echo "Initializing the already-published combined CLOB and Meme V2 package..."
  curl -fsS --max-time 15 \
    "$REST_URL/accounts/$CLOB_ADDRESS/module/meme_launchpad" >/dev/null
fi

view_call() {
  local function_id="$1"
  local arguments="${2:-[]}"
  local payload
  payload="$(jq -nc \
    --arg function "$function_id" \
    --argjson arguments "$arguments" \
    '{function: $function, type_arguments: [], arguments: $arguments}')"
  curl -fsS --max-time 15 -X POST "$REST_URL/view" \
    -H "Content-Type: application/json" \
    -d "$payload"
}

run_entry() {
  local profile_dir="$1"
  local profile="$2"
  shift 2
  local function_id="$1"
  shift
  (
    cd "$profile_dir"
    run_command=(
      "$APTOS_BIN" move run
      --function-id "$function_id" \
      --profile "$profile" \
      --url "$REST_URL" \
      --expiration-secs 120 \
      --connection-timeout-secs 120 \
      --assume-yes
    )
    if (($# > 0)); then
      run_command+=(--args "$@")
    fi
    "${run_command[@]}"
  )
}

if [[ "$(view_call "$CLOB_ADDRESS::meme_market_adapter::initialized" | jq -r '.[0]')" != "true" ]]; then
  run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
    "$CLOB_ADDRESS::meme_market_adapter::initialize_adapter"
fi
if [[ "$(view_call "$MEME_ADDRESS::meme_config::initialized" | jq -r '.[0]')" != "true" ]]; then
  echo "Meme Config was not initialized by first publish; refusing unsafe recovery." >&2
  exit 1
fi
if [[ "$(view_call "$MEME_ADDRESS::meme_config::templates_initialized" | jq -r '.[0]')" != "true" ]]; then
  run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
    "$MEME_ADDRESS::meme_config::initialize_templates"
fi
if [[ "$(view_call "$MEME_ADDRESS::meme_config::graduation_templates_initialized" | jq -r '.[0]')" != "true" ]]; then
  run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
    "$MEME_ADDRESS::meme_config::initialize_graduation_templates"
fi
if [[ "$(view_call "$MEME_ADDRESS::meme_registry::initialized" | jq -r '.[0]')" != "true" ]]; then
  run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
    "$MEME_ADDRESS::meme_registry::initialize_registry"
fi

# Configuration is always performed with the global creation switch closed.
if [[ "$(view_call "$MEME_ADDRESS::meme_config::creation_enabled" | jq -r '.[0]')" == "true" ]]; then
  run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
    "$MEME_ADDRESS::meme_config::set_creation_enabled" "bool:false"
fi
controller_address="$(view_call "$MEME_ADDRESS::meme_config::controller_address" | jq -er '.[0]')"
run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
  "$CLOB_ADDRESS::meme_market_adapter::set_integrator" \
  "address:$controller_address" "bool:true"

template_id="$(jq -r '.templateId' "$CONFIG_FILE")"
launch_enabled="$(jq -r '.launch.enabled' "$CONFIG_FILE")"
fixed_supply="$(jq -r '.launch.fixedSupply' "$CONFIG_FILE")"
decimals="$(jq -r '.launch.decimals' "$CONFIG_FILE")"
virtual_apt_reserve="$(jq -r '.launch.virtualAptReserve' "$CONFIG_FILE")"
graduation_apt_threshold="$(jq -r '.launch.graduationAptThreshold' "$CONFIG_FILE")"
curve_fee_bps="$(jq -r '.launch.curveFeeBps' "$CONFIG_FILE")"
creator_fee_share_bps="$(jq -r '.launch.creatorFeeShareBps' "$CONFIG_FILE")"
run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
  "$MEME_ADDRESS::meme_config::set_template" \
  "u64:$template_id" "bool:$launch_enabled" "u64:$fixed_supply" \
  "u8:$decimals" "u64:$virtual_apt_reserve" \
  "u64:$graduation_apt_threshold" "u64:$curve_fee_bps" \
  "u64:$creator_fee_share_bps"

price_scale="$(jq -r '.graduation.priceScale' "$CONFIG_FILE")"
size_scale="$(jq -r '.graduation.sizeScale' "$CONFIG_FILE")"
tick_size="$(jq -r '.graduation.tickSize' "$CONFIG_FILE")"
lot_size="$(jq -r '.graduation.lotSize' "$CONFIG_FILE")"
taker_fee_bps="$(jq -r '.graduation.takerFeeBps' "$CONFIG_FILE")"
liquidity_bps="$(jq -r '.graduation.liquidityBps' "$CONFIG_FILE")"
order_step_bps="$(jq -r '.graduation.orderStepBps' "$CONFIG_FILE")"
order_count_per_side="$(jq -r '.graduation.orderCountPerSide' "$CONFIG_FILE")"
run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
  "$MEME_ADDRESS::meme_config::set_graduation_template" \
  "u64:$template_id" "u64:$price_scale" "u64:$size_scale" \
  "u64:$tick_size" "u64:$lot_size" "u64:$taker_fee_bps" \
  "u64:$liquidity_bps" "u64:$order_step_bps" \
  "u64:$order_count_per_side"

gate_command+=(
  --module-address "$CLOB_ADDRESS"
  --controller-address "$controller_address"
  --template-config "$CONFIG_FILE"
)
"${gate_command[@]}"

if [[ "$ENABLE_CREATION" == "1" ]]; then
  run_entry "$CLOB_PROFILE_DIR" "$CLOB_PROFILE" \
    "$MEME_ADDRESS::meme_config::set_creation_enabled" "bool:true"
  "${gate_command[@]}" --creation-enabled
fi

mkdir -p "$(dirname "$DEPLOYMENT_FILE")"
deployment_tmp="$DEPLOYMENT_FILE.tmp"
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")"
ledger_version="$(jq -r '.ledger_version' <<<"$ledger_info")"
deployment_mode="standard"
if [[ "$CANARY" == "1" && "$SKIP_AUDIT" == "1" ]]; then
  deployment_mode="devnet-canary-unaudited"
elif [[ "$CANARY" == "1" ]]; then
  deployment_mode="devnet-canary"
fi
jq -n \
  --arg network "$NETWORK" \
  --arg restUrl "$REST_URL" \
  --arg profile "$CLOB_PROFILE" \
  --arg clobAddress "$CLOB_ADDRESS" \
  --arg memeAddress "$MEME_ADDRESS" \
  --arg controllerAddress "$controller_address" \
  --arg templateId "$template_id" \
  --arg deploymentMode "$deployment_mode" \
  --arg canaryPolicy "$CANARY_POLICY" \
  --arg canaryConfigSha256 "$CANARY_CONFIG_SHA256" \
  --arg ledgerVersion "$ledger_version" \
  --argjson chainId "$chain_id" \
  --argjson creationEnabled "$([[ "$ENABLE_CREATION" == "1" ]] && echo true || echo false)" \
  --argjson auditSkipped "$([[ "$SKIP_AUDIT" == "1" ]] && echo true || echo false)" \
  '{
    configured: true,
    network: $network,
    restUrl: $restUrl,
    chainId: $chainId,
    ledgerVersion: $ledgerVersion,
    profile: $profile,
    clobProfile: $profile,
    memeProfile: $profile,
    moduleAddress: $clobAddress,
    clobAddress: $clobAddress,
    memeAddress: $memeAddress,
    controllerAddress: $controllerAddress,
    templateId: $templateId,
    deploymentMode: $deploymentMode,
    auditSkipped: $auditSkipped,
    canaryPolicy: (if $canaryPolicy == "" then null else $canaryPolicy end),
    canaryConfigSha256: (if $canaryConfigSha256 == "" then null else $canaryConfigSha256 end),
    creationEnabled: $creationEnabled
  }' >"$deployment_tmp"
mv "$deployment_tmp" "$DEPLOYMENT_FILE"

echo "Meme Launch V2 deployment is ready."
echo "  Package address: $CLOB_ADDRESS"
echo "  Controller address: $controller_address"
echo "  Creation enabled: $([[ "$ENABLE_CREATION" == "1" ]] && echo true || echo false)"
echo "  Audit skipped: $([[ "$SKIP_AUDIT" == "1" ]] && echo true || echo false)"
if [[ "$CANARY" == "1" ]]; then
  echo "  Canary policy: $CANARY_POLICY"
  echo "  Canary config SHA-256: $CANARY_CONFIG_SHA256"
fi
echo "  Deployment config: $DEPLOYMENT_FILE"
