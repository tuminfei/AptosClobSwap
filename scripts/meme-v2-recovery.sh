#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"

ACTION="status"
APPLY=0
CONFIRMATION=""
DEPLOYMENT_FILE=""
PROFILE=""
PROFILE_DIR=""
EVIDENCE_FILE=""
ENABLE_CREATION=0
LAUNCH_IDS=()
MARKET_IDS=()

if [[ -n "${APTOS_BIN:-}" ]]; then
  APTOS_BIN="$APTOS_BIN"
elif [[ -x "$REPO_ROOT/target/release/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/release/aptos"
else
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi

usage() {
  cat <<'EOF'
Inspect, contain, or recover a Meme V2 deployment.

Usage:
  scripts/meme-v2-recovery.sh --deployment <json> [options]

Options:
  --action <status|contain|recover>  Operation (default: status)
  --launch-id <u64>                 Launch to pause/restore; repeatable
  --market-id <u64>                 CLOB market to pause/restore; repeatable
  --profile <name>                  Publisher/admin Aptos profile
  --profile-dir <path>              Aptos profile directory
  --enable-creation                 Recover the global creation switch last
  --apply                           Submit transactions
  --confirm <value>                 Required value: <action>:<module-address>
  --evidence <path>                 Write before/after JSON and transaction hashes
  -h, --help                        Show this help

Without --apply, status is read-only and contain/recover print the required
confirmation without submitting. Containment closes creation, revokes the
Controller Adapter, then pauses requested launches and markets. Recovery runs
the reverse order; creation remains closed unless --enable-creation is explicit.
EOF
}

while (($# > 0)); do
  case "$1" in
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --action) ACTION="${2:?Missing value for --action}"; shift 2 ;;
    --launch-id) LAUNCH_IDS+=("${2:?Missing value for --launch-id}"); shift 2 ;;
    --market-id) MARKET_IDS+=("${2:?Missing value for --market-id}"); shift 2 ;;
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --enable-creation) ENABLE_CREATION=1; shift ;;
    --apply) APPLY=1; shift ;;
    --confirm) CONFIRMATION="${2:?Missing value for --confirm}"; shift 2 ;;
    --evidence) EVIDENCE_FILE="${2:?Missing value for --evidence}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$ACTION" in
  status|contain|recover) ;;
  *) echo "--action must be status, contain, or recover." >&2; exit 2 ;;
esac
if [[ "$ACTION" == "status" && "$APPLY" == "1" ]]; then
  echo "--apply is not valid with --action status." >&2
  exit 2
fi
if [[ "$ACTION" != "recover" && "$ENABLE_CREATION" == "1" ]]; then
  echo "--enable-creation is valid only with --action recover." >&2
  exit 2
fi
for value in \
  ${LAUNCH_IDS[@]+"${LAUNCH_IDS[@]}"} \
  ${MARKET_IDS[@]+"${MARKET_IDS[@]}"}; do
  if ! [[ "$value" =~ ^(0|[1-9][0-9]*)$ ]]; then
    echo "Launch and market IDs must be decimal integers." >&2
    exit 2
  fi
done

command -v curl >/dev/null || { echo "Required command not found: curl" >&2; exit 1; }
command -v jq >/dev/null || { echo "Required command not found: jq" >&2; exit 1; }
if [[ -z "$DEPLOYMENT_FILE" || ! -f "$DEPLOYMENT_FILE" ]]; then
  echo "A readable --deployment JSON file is required." >&2
  exit 2
fi

MODULE_ADDRESS="$(jq -er '.moduleAddress | select(type == "string")' "$DEPLOYMENT_FILE")"
REST_URL="$(jq -er '.restUrl | select(type == "string")' "$DEPLOYMENT_FILE")"
EXPECTED_CHAIN_ID="$(jq -er '.chainId' "$DEPLOYMENT_FILE")"
CONTROLLER_ADDRESS="$(jq -er '
  (.controllerAddress // .meme.controllerAddress)
  | select(type == "string")
' "$DEPLOYMENT_FILE")"
NETWORK="$(jq -er '.network | select(. == "local" or . == "devnet")' "$DEPLOYMENT_FILE")"
REST_URL="${REST_URL%/}"
PROFILE="${PROFILE:-$(jq -r '.profile // .clobProfile // empty' "$DEPLOYMENT_FILE")}"
if [[ -z "$PROFILE_DIR" ]]; then
  PROFILE_DIR="$PROJECT_DIR/.$([[ "$NETWORK" == "local" ]] && echo localnet || echo devnet)/deployer"
fi

ledger="$(curl -fsS --max-time 15 "$REST_URL")"
ACTUAL_CHAIN_ID="$(jq -r '.chain_id // empty' <<<"$ledger")"
if [[ "$ACTUAL_CHAIN_ID" != "$EXPECTED_CHAIN_ID" ]]; then
  echo "Chain ID mismatch: expected $EXPECTED_CHAIN_ID, received $ACTUAL_CHAIN_ID." >&2
  exit 1
fi

view_call() {
  local function_id="$1"
  local arguments="${2:-[]}"
  curl -fsS --max-time 15 -X POST "$REST_URL/view" \
    -H "Content-Type: application/json" \
    -d "$(jq -nc \
      --arg function "$function_id" \
      --argjson arguments "$arguments" \
      '{function: $function, type_arguments: [], arguments: $arguments}')"
}

snapshot() {
  local creation authorized launch_values market_values id status enabled
  creation="$(view_call "$MODULE_ADDRESS::meme_config::creation_enabled" | jq -r '.[0]')"
  authorized="$(view_call \
    "$MODULE_ADDRESS::meme_market_adapter::is_integrator_authorized" \
    "$(jq -nc --arg controller "$CONTROLLER_ADDRESS" '[$controller]')" \
    | jq -r '.[0]')"
  launch_values='[]'
  for id in ${LAUNCH_IDS[@]+"${LAUNCH_IDS[@]}"}; do
    status="$(view_call "$MODULE_ADDRESS::meme_launchpad::status" \
      "$(jq -nc --arg id "$id" '[$id]')" | jq -r '.[0]')"
    launch_values="$(jq -c \
      --arg id "$id" --arg status "$status" \
      '. + [{launchId: $id, status: $status}]' <<<"$launch_values")"
  done
  market_values='[]'
  for id in ${MARKET_IDS[@]+"${MARKET_IDS[@]}"}; do
    enabled="$(view_call "$MODULE_ADDRESS::swap_market_registry::market_enabled" \
      "$(jq -nc --arg id "$id" '[$id]')" | jq -r '.[0]')"
    market_values="$(jq -c \
      --arg id "$id" --argjson enabled "$enabled" \
      '. + [{marketId: $id, enabled: $enabled}]' <<<"$market_values")"
  done
  jq -nc \
    --argjson creationEnabled "$creation" \
    --argjson adapterAuthorized "$authorized" \
    --argjson launches "$launch_values" \
    --argjson markets "$market_values" \
    '{creationEnabled: $creationEnabled, adapterAuthorized: $adapterAuthorized, launches: $launches, markets: $markets}'
}

BEFORE="$(snapshot)"
if [[ "$ACTION" == "contain" ]] && ! jq -e '
  all(.launches[]; .status == "1" or .status == "2" or .status == "6")
' <<<"$BEFORE" >/dev/null; then
  echo "Containment requested for a launch that is not curve-active, buy-paused, or already emergency-paused." >&2
  exit 1
fi
REQUIRED_CONFIRMATION="$ACTION:$MODULE_ADDRESS"
if [[ "$ACTION" != "status" && "$APPLY" != "1" ]]; then
  echo "Dry run only; no transactions submitted."
  echo "Re-run with --apply --confirm '$REQUIRED_CONFIRMATION'"
  jq . <<<"$BEFORE"
  exit 0
fi
if [[ "$APPLY" == "1" && "$CONFIRMATION" != "$REQUIRED_CONFIRMATION" ]]; then
  echo "Confirmation mismatch. Required: $REQUIRED_CONFIRMATION" >&2
  exit 2
fi

TRANSACTIONS='[]'
run_entry() {
  local function_id="$1"
  shift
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
  transaction_hash="$(jq -r '.Result.transaction_hash // .transaction_hash // empty' <<<"$output")"
  if [[ -z "$transaction_hash" ]]; then
    echo "Unable to extract transaction hash for $function_id." >&2
    echo "$output" >&2
    exit 1
  fi
  TRANSACTIONS="$(jq -c \
    --arg function "$function_id" --arg hash "$transaction_hash" \
    '. + [{function: $function, transactionHash: $hash}]' <<<"$TRANSACTIONS")"
  echo "Committed $function_id: $transaction_hash"
}

if [[ "$ACTION" != "status" ]]; then
  if [[ ! -x "$APTOS_BIN" ]]; then
    echo "Aptos CLI not found: $APTOS_BIN" >&2
    exit 1
  fi
  if [[ -z "$PROFILE" || ! -f "$PROFILE_DIR/.aptos/config.yaml" ]]; then
    echo "Publisher/admin profile is required for write actions." >&2
    exit 1
  fi
fi

if [[ "$ACTION" == "contain" ]]; then
  if [[ "$(jq -r '.creationEnabled' <<<"$BEFORE")" == "true" ]]; then
    run_entry "$MODULE_ADDRESS::meme_config::set_creation_enabled" "bool:false"
  fi
  if [[ "$(jq -r '.adapterAuthorized' <<<"$BEFORE")" == "true" ]]; then
    run_entry "$MODULE_ADDRESS::meme_market_adapter::set_integrator" \
      "address:$CONTROLLER_ADDRESS" "bool:false"
  fi
  for id in ${LAUNCH_IDS[@]+"${LAUNCH_IDS[@]}"}; do
    status="$(view_call "$MODULE_ADDRESS::meme_launchpad::status" \
      "$(jq -nc --arg id "$id" '[$id]')" | jq -r '.[0]')"
    if [[ "$status" == "1" || "$status" == "2" ]]; then
      run_entry "$MODULE_ADDRESS::meme_launchpad::set_emergency_paused" \
        "u64:$id" "bool:true"
    elif [[ "$status" != "6" ]]; then
      echo "Launch $id has non-pausable status $status." >&2
      exit 1
    fi
  done
  for id in ${MARKET_IDS[@]+"${MARKET_IDS[@]}"}; do
    if [[ "$(view_call "$MODULE_ADDRESS::swap_market_registry::market_enabled" \
      "$(jq -nc --arg id "$id" '[$id]')" | jq -r '.[0]')" == "true" ]]; then
      run_entry "$MODULE_ADDRESS::swap_market_registry::set_market_enabled" \
        "u64:$id" "bool:false"
    fi
  done
elif [[ "$ACTION" == "recover" ]]; then
  if [[ "$(jq -r '.creationEnabled' <<<"$BEFORE")" == "true" ]]; then
    run_entry "$MODULE_ADDRESS::meme_config::set_creation_enabled" "bool:false"
  fi
  if [[ "$(jq -r '.adapterAuthorized' <<<"$BEFORE")" != "true" ]]; then
    run_entry "$MODULE_ADDRESS::meme_market_adapter::set_integrator" \
      "address:$CONTROLLER_ADDRESS" "bool:true"
  fi
  for id in ${LAUNCH_IDS[@]+"${LAUNCH_IDS[@]}"}; do
    if [[ "$(view_call "$MODULE_ADDRESS::meme_launchpad::status" \
      "$(jq -nc --arg id "$id" '[$id]')" | jq -r '.[0]')" == "6" ]]; then
      run_entry "$MODULE_ADDRESS::meme_launchpad::set_emergency_paused" \
        "u64:$id" "bool:false"
    fi
  done
  for id in ${MARKET_IDS[@]+"${MARKET_IDS[@]}"}; do
    if [[ "$(view_call "$MODULE_ADDRESS::swap_market_registry::market_enabled" \
      "$(jq -nc --arg id "$id" '[$id]')" | jq -r '.[0]')" != "true" ]]; then
      run_entry "$MODULE_ADDRESS::swap_market_registry::set_market_enabled" \
        "u64:$id" "bool:true"
    fi
  done
  if [[ "$ENABLE_CREATION" == "1" ]] \
    && [[ "$(view_call "$MODULE_ADDRESS::meme_config::creation_enabled" | jq -r '.[0]')" != "true" ]]; then
    run_entry "$MODULE_ADDRESS::meme_config::set_creation_enabled" "bool:true"
  fi
fi

AFTER="$(snapshot)"
if [[ "$ACTION" == "contain" ]]; then
  jq -e '
    .creationEnabled == false
    and .adapterAuthorized == false
    and all(.launches[]; .status == "6")
    and all(.markets[]; .enabled == false)
  ' <<<"$AFTER" >/dev/null
elif [[ "$ACTION" == "recover" ]]; then
  jq -e --argjson creation "$([[ "$ENABLE_CREATION" == "1" ]] && echo true || echo false)" '
    .creationEnabled == $creation
    and .adapterAuthorized == true
    and all(.launches[]; .status != "6")
    and all(.markets[]; .enabled == true)
  ' <<<"$AFTER" >/dev/null
fi

RESULT="$(jq -nc \
  --arg action "$ACTION" \
  --arg network "$NETWORK" \
  --arg chainId "$ACTUAL_CHAIN_ID" \
  --arg moduleAddress "$MODULE_ADDRESS" \
  --arg controllerAddress "$CONTROLLER_ADDRESS" \
  --argjson before "$BEFORE" \
  --argjson after "$AFTER" \
  --argjson transactions "$TRANSACTIONS" \
  '{
    schemaVersion: 1,
    generatedAt: (now | todateiso8601),
    action: $action,
    network: $network,
    chainId: $chainId,
    moduleAddress: $moduleAddress,
    controllerAddress: $controllerAddress,
    before: $before,
    after: $after,
    transactions: $transactions
  }')"

if [[ -n "$EVIDENCE_FILE" ]]; then
  mkdir -p "$(dirname "$EVIDENCE_FILE")"
  printf '%s\n' "$RESULT" | jq . >"$EVIDENCE_FILE"
  echo "Evidence: $EVIDENCE_FILE"
fi
jq . <<<"$RESULT"
