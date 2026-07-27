#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"

DEPLOYMENT_FILE="$PROJECT_DIR/.localnet/deployment.json"
EVIDENCE_FILE="$PROJECT_DIR/.localnet/meme-v2-launch-recovery.json"
PROFILE=""
PROFILE_DIR=""
SMALL_BUY_AMOUNT="100000"
THRESHOLD_BUY_AMOUNT="1000000"
MAX_GAS="2000000"

if [[ -n "${APTOS_BIN:-}" ]]; then
  APTOS_BIN="$APTOS_BIN"
elif [[ -x "$REPO_ROOT/target/release/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/release/aptos"
else
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi

usage() {
  cat <<'EOF'
Exercise the Meme V2 Launch containment and graduation recovery path on Localnet.

Usage:
  scripts/test-local-meme-recovery.sh [options]

Options:
  --deployment <json>       Localnet deployment file
  --profile <name>          Publisher/admin Aptos profile
  --profile-dir <path>      Aptos profile directory
  --evidence <path>         Evidence JSON output
  --small-buy <octas>       First buy amount (default: 100000)
  --threshold-buy <octas>   Graduation-threshold buy (default: 1000000)
  --max-gas <units>         Explicit gas limit to bypass slow Localnet simulation
  -h, --help                Show this help

The Localnet and deployment must already be running. The script creates a Meme,
checks 1 -> 6 -> 1 emergency-pause recovery, proves graduation rolls back while
the Controller Adapter is revoked, restores authorization, graduates the Launch,
and reopens global creation last. A failure trap restores operational controls.
EOF
}

while (($# > 0)); do
  case "$1" in
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --evidence) EVIDENCE_FILE="${2:?Missing value for --evidence}"; shift 2 ;;
    --small-buy) SMALL_BUY_AMOUNT="${2:?Missing value for --small-buy}"; shift 2 ;;
    --threshold-buy) THRESHOLD_BUY_AMOUNT="${2:?Missing value for --threshold-buy}"; shift 2 ;;
    --max-gas) MAX_GAS="${2:?Missing value for --max-gas}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

for value in "$SMALL_BUY_AMOUNT" "$THRESHOLD_BUY_AMOUNT" "$MAX_GAS"; do
  if ! [[ "$value" =~ ^[1-9][0-9]*$ ]]; then
    echo "Buy amounts must be positive decimal integers." >&2
    exit 2
  fi
done

command -v curl >/dev/null || { echo "Required command not found: curl" >&2; exit 1; }
command -v jq >/dev/null || { echo "Required command not found: jq" >&2; exit 1; }
if [[ ! -f "$DEPLOYMENT_FILE" ]]; then
  echo "Localnet deployment file not found: $DEPLOYMENT_FILE" >&2
  exit 2
fi
if [[ ! -x "$APTOS_BIN" ]]; then
  echo "Aptos CLI not found: $APTOS_BIN" >&2
  exit 1
fi

NETWORK="$(jq -er '.network | select(. == "local")' "$DEPLOYMENT_FILE")"
MODULE_ADDRESS="$(jq -er '.moduleAddress | select(type == "string")' "$DEPLOYMENT_FILE")"
REST_URL="$(jq -er '.restUrl | select(type == "string")' "$DEPLOYMENT_FILE")"
EXPECTED_CHAIN_ID="$(jq -er '.chainId' "$DEPLOYMENT_FILE")"
CONTROLLER_ADDRESS="$(jq -er '
  (.controllerAddress // .meme.controllerAddress)
  | select(type == "string")
' "$DEPLOYMENT_FILE")"
TEMPLATE_ID="$(jq -er '.meme.templateId | select(type == "string")' "$DEPLOYMENT_FILE")"
PROFILE="${PROFILE:-$(jq -r '.profile // empty' "$DEPLOYMENT_FILE")}"
PROFILE_DIR="${PROFILE_DIR:-$PROJECT_DIR/.localnet/deployer}"
REST_URL="${REST_URL%/}"

if [[ -z "$PROFILE" || ! -f "$PROFILE_DIR/.aptos/config.yaml" ]]; then
  echo "Local publisher/admin profile is required." >&2
  exit 1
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

view_scalar() {
  view_call "$1" "${2:-[]}" | jq -r '.[0]'
}

assert_equal() {
  local expected="$1"
  local actual="$2"
  local label="$3"
  if [[ "$actual" != "$expected" ]]; then
    echo "$label: expected $expected, received $actual." >&2
    exit 1
  fi
  echo "Verified $label: $actual"
}

DIRECT_TRANSACTIONS='[]'
LAST_TRANSACTION_HASH=""
run_entry() {
  local step="$1"
  local function_id="$2"
  shift 2
  local command output command_status
  command=(
    "$APTOS_BIN" move run
    --function-id "$function_id"
    --profile "$PROFILE"
    --url "$REST_URL"
    --expiration-secs 120
    --connection-timeout-secs 120
    --max-gas "$MAX_GAS"
    --assume-yes
  )
  if (($# > 0)); then command+=(--args "$@"); fi
  set +e
  output="$(cd "$PROFILE_DIR" && "${command[@]}")"
  command_status=$?
  set -e
  if [[ "$command_status" != "0" ]]; then
    echo "Transaction failed for $function_id." >&2
    echo "$output" >&2
    exit "$command_status"
  fi
  LAST_TRANSACTION_HASH="$(jq -r \
    '.Result.transaction_hash // .transaction_hash // empty' <<<"$output")"
  if [[ -z "$LAST_TRANSACTION_HASH" ]]; then
    echo "Unable to extract transaction hash for $function_id." >&2
    echo "$output" >&2
    exit 1
  fi
  DIRECT_TRANSACTIONS="$(jq -c \
    --arg step "$step" \
    --arg function "$function_id" \
    --arg hash "$LAST_TRANSACTION_HASH" \
    '. + [{step: $step, function: $function, transactionHash: $hash}]' \
    <<<"$DIRECT_TRANSACTIONS")"
  echo "Committed $step: $LAST_TRANSACTION_HASH"
}

creation_before="$(view_scalar "$MODULE_ADDRESS::meme_config::creation_enabled")"
adapter_before="$(view_scalar \
  "$MODULE_ADDRESS::meme_market_adapter::is_integrator_authorized" \
  "$(jq -nc --arg controller "$CONTROLLER_ADDRESS" '[$controller]')")"
assert_equal "true" "$creation_before" "initial creation switch"
assert_equal "true" "$adapter_before" "initial Adapter authorization"

LAUNCH_ID="$(view_scalar "$MODULE_ADDRESS::meme_registry::launch_count")"
MARKET_COUNT_BEFORE="$(view_scalar "$MODULE_ADDRESS::swap_market_registry::market_count")"
RUN_ID="$(date -u +%Y%m%d%H%M%S)"
CONTAINMENT_EVIDENCE="$PROJECT_DIR/.localnet/meme-v2-launch-containment-$RUN_ID.json"
AUTH_RECOVERY_EVIDENCE="$PROJECT_DIR/.localnet/meme-v2-launch-auth-recovery-$RUN_ID.json"
FINAL_RECOVERY_EVIDENCE="$PROJECT_DIR/.localnet/meme-v2-launch-final-recovery-$RUN_ID.json"
RECOVERY_LOG="$PROJECT_DIR/.localnet/meme-v2-launch-recovery-$RUN_ID.log"
cleanup_needed=0

cleanup() {
  local status=$?
  if [[ "$cleanup_needed" == "1" ]] && curl -fsS --max-time 2 "$REST_URL" >/dev/null 2>&1; then
    echo "Restoring Meme V2 operational controls after an interrupted drill..." >&2
    bash "$SCRIPT_DIR/meme-v2-recovery.sh" \
      --deployment "$DEPLOYMENT_FILE" \
      --action recover \
      --launch-id "$LAUNCH_ID" \
      --enable-creation \
      --apply \
      --confirm "recover:$MODULE_ADDRESS" \
      >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

run_entry "create_meme" \
  "$MODULE_ADDRESS::meme_launchpad::create_meme" \
  "u64:$TEMPLATE_ID" \
  "string:Recovery Meme $RUN_ID" \
  "string:REC$RUN_ID" \
  "string:" \
  "string:"
cleanup_needed=1
assert_equal "0" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "created Launch status"

quote="$(view_call "$MODULE_ADDRESS::meme_launchpad::quote_buy" \
  "$(jq -nc --arg id "$LAUNCH_ID" --arg amount "$SMALL_BUY_AMOUNT" \
    '[$id, $amount]')")"
small_token_out="$(jq -r '.[0]' <<<"$quote")"
deadline="$(( $(jq -r '.ledger_timestamp' <<<"$ledger") / 1000000 + 600 ))"
run_entry "activate_curve" \
  "$MODULE_ADDRESS::meme_launchpad::buy_exact_in" \
  "u64:$LAUNCH_ID" \
  "u64:$SMALL_BUY_AMOUNT" \
  "u64:$small_token_out" \
  "u64:$deadline"
assert_equal "1" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "curve-active Launch status"

echo "Containing Launch $LAUNCH_ID..."
bash "$SCRIPT_DIR/meme-v2-recovery.sh" \
  --deployment "$DEPLOYMENT_FILE" \
  --action contain \
  --launch-id "$LAUNCH_ID" \
  --apply \
  --confirm "contain:$MODULE_ADDRESS" \
  --evidence "$CONTAINMENT_EVIDENCE" \
  >"$RECOVERY_LOG"
assert_equal "false" \
  "$(view_scalar "$MODULE_ADDRESS::meme_config::creation_enabled")" \
  "contained creation switch"
assert_equal "false" \
  "$(view_scalar \
    "$MODULE_ADDRESS::meme_market_adapter::is_integrator_authorized" \
    "$(jq -nc --arg controller "$CONTROLLER_ADDRESS" '[$controller]')")" \
  "contained Adapter authorization"
assert_equal "6" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "emergency-paused Launch status"

run_entry "resume_launch_while_adapter_revoked" \
  "$MODULE_ADDRESS::meme_launchpad::set_emergency_paused" \
  "u64:$LAUNCH_ID" \
  "bool:false"
assert_equal "1" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "restored pre-emergency Launch status"
assert_equal "false" \
  "$(view_scalar \
    "$MODULE_ADDRESS::meme_market_adapter::is_integrator_authorized" \
    "$(jq -nc --arg controller "$CONTROLLER_ADDRESS" '[$controller]')")" \
  "Adapter remains revoked after Launch resume"

quote="$(view_call "$MODULE_ADDRESS::meme_launchpad::quote_buy" \
  "$(jq -nc --arg id "$LAUNCH_ID" --arg amount "$THRESHOLD_BUY_AMOUNT" \
    '[$id, $amount]')")"
threshold_token_out="$(jq -r '.[0]' <<<"$quote")"
run_entry "cross_graduation_threshold" \
  "$MODULE_ADDRESS::meme_launchpad::buy_exact_in" \
  "u64:$LAUNCH_ID" \
  "u64:$THRESHOLD_BUY_AMOUNT" \
  "u64:$threshold_token_out" \
  "u64:$deadline"
assert_equal "2" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "graduation-threshold Launch status"

set +e
GRADUATION_FAILURE_OUTPUT="$(
  cd "$PROFILE_DIR" && "$APTOS_BIN" move run \
    --function-id "$MODULE_ADDRESS::meme_launchpad::graduate" \
    --profile "$PROFILE" \
    --url "$REST_URL" \
    --expiration-secs 120 \
    --connection-timeout-secs 120 \
    --assume-yes \
    --args "u64:$LAUNCH_ID" 2>&1
)"
GRADUATION_FAILURE_STATUS=$?
set -e
if [[ "$GRADUATION_FAILURE_STATUS" == "0" ]]; then
  echo "Graduation unexpectedly succeeded while Adapter authorization was revoked." >&2
  exit 1
fi
if ! grep -Eiq \
  'meme_market_adapter.*(EINTEGRATOR_NOT_AUTHORIZED|0x2)|EINTEGRATOR_NOT_AUTHORIZED' \
  <<<"$GRADUATION_FAILURE_OUTPUT"; then
  echo "Graduation failed for an unexpected reason." >&2
  echo "$GRADUATION_FAILURE_OUTPUT" >&2
  exit 1
fi
echo "Verified unauthorized graduation rollback."
assert_equal "2" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "Launch status after failed graduation"
assert_equal "$MARKET_COUNT_BEFORE" \
  "$(view_scalar "$MODULE_ADDRESS::swap_market_registry::market_count")" \
  "market count after failed graduation"

echo "Recovering Adapter authorization while creation remains closed..."
bash "$SCRIPT_DIR/meme-v2-recovery.sh" \
  --deployment "$DEPLOYMENT_FILE" \
  --action recover \
  --launch-id "$LAUNCH_ID" \
  --apply \
  --confirm "recover:$MODULE_ADDRESS" \
  --evidence "$AUTH_RECOVERY_EVIDENCE" \
  >>"$RECOVERY_LOG"
assert_equal "true" \
  "$(view_scalar \
    "$MODULE_ADDRESS::meme_market_adapter::is_integrator_authorized" \
    "$(jq -nc --arg controller "$CONTROLLER_ADDRESS" '[$controller]')")" \
  "recovered Adapter authorization"
assert_equal "false" \
  "$(view_scalar "$MODULE_ADDRESS::meme_config::creation_enabled")" \
  "creation remains closed before graduation"

run_entry "graduate_after_authorization_recovery" \
  "$MODULE_ADDRESS::meme_launchpad::graduate" \
  "u64:$LAUNCH_ID"
assert_equal "4" \
  "$(view_scalar "$MODULE_ADDRESS::meme_launchpad::status" \
    "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")" \
  "graduated Launch status"
MARKET_COUNT_AFTER="$(view_scalar "$MODULE_ADDRESS::swap_market_registry::market_count")"
assert_equal "$((MARKET_COUNT_BEFORE + 1))" "$MARKET_COUNT_AFTER" \
  "market count after successful graduation"
GRADUATION_INFO="$(view_call "$MODULE_ADDRESS::meme_launchpad::graduation_info" \
  "$(jq -nc --arg id "$LAUNCH_ID" '[$id]')")"
GRADUATED_MARKET_ID="$(jq -r '.[0]' <<<"$GRADUATION_INFO")"

echo "Reopening global Meme creation as the final recovery step..."
bash "$SCRIPT_DIR/meme-v2-recovery.sh" \
  --deployment "$DEPLOYMENT_FILE" \
  --action recover \
  --enable-creation \
  --apply \
  --confirm "recover:$MODULE_ADDRESS" \
  --evidence "$FINAL_RECOVERY_EVIDENCE" \
  >>"$RECOVERY_LOG"
assert_equal "true" \
  "$(view_scalar "$MODULE_ADDRESS::meme_config::creation_enabled")" \
  "final creation switch"
assert_equal "true" \
  "$(view_scalar \
    "$MODULE_ADDRESS::meme_market_adapter::is_integrator_authorized" \
    "$(jq -nc --arg controller "$CONTROLLER_ADDRESS" '[$controller]')")" \
  "final Adapter authorization"

CONTAINMENT_TRANSACTIONS="$(jq -c '.transactions' "$CONTAINMENT_EVIDENCE")"
AUTH_RECOVERY_TRANSACTIONS="$(jq -c '.transactions' "$AUTH_RECOVERY_EVIDENCE")"
FINAL_RECOVERY_TRANSACTIONS="$(jq -c '.transactions' "$FINAL_RECOVERY_EVIDENCE")"
FAILURE_EXCERPT="$(printf '%s' "$GRADUATION_FAILURE_OUTPUT" | tail -c 4000)"
mkdir -p "$(dirname "$EVIDENCE_FILE")"
jq -n \
  --arg network "$NETWORK" \
  --arg chainId "$ACTUAL_CHAIN_ID" \
  --arg moduleAddress "$MODULE_ADDRESS" \
  --arg controllerAddress "$CONTROLLER_ADDRESS" \
  --arg templateId "$TEMPLATE_ID" \
  --arg launchId "$LAUNCH_ID" \
  --arg marketId "$GRADUATED_MARKET_ID" \
  --arg marketCountBefore "$MARKET_COUNT_BEFORE" \
  --arg marketCountAfter "$MARKET_COUNT_AFTER" \
  --arg failureStatus "$GRADUATION_FAILURE_STATUS" \
  --arg failureExcerpt "$FAILURE_EXCERPT" \
  --argjson directTransactions "$DIRECT_TRANSACTIONS" \
  --argjson containmentTransactions "$CONTAINMENT_TRANSACTIONS" \
  --argjson authRecoveryTransactions "$AUTH_RECOVERY_TRANSACTIONS" \
  --argjson finalRecoveryTransactions "$FINAL_RECOVERY_TRANSACTIONS" \
  '{
    schemaVersion: 1,
    generatedAt: (now | todateiso8601),
    network: $network,
    chainId: $chainId,
    moduleAddress: $moduleAddress,
    controllerAddress: $controllerAddress,
    templateId: $templateId,
    launchId: $launchId,
    graduatedMarketId: $marketId,
    statePath: ["0", "1", "6", "1", "2", "2", "4"],
    marketCount: {
      before: $marketCountBefore,
      afterFailedGraduation: $marketCountBefore,
      afterSuccessfulGraduation: $marketCountAfter
    },
    unauthorizedGraduation: {
      exitStatus: $failureStatus,
      expectedAbort: "meme_market_adapter::EINTEGRATOR_NOT_AUTHORIZED (0x2)",
      launchStatusAfterRollback: "2",
      outputExcerpt: $failureExcerpt,
      passed: true
    },
    transactions: {
      direct: $directTransactions,
      containment: $containmentTransactions,
      authorizationRecovery: $authRecoveryTransactions,
      finalRecovery: $finalRecoveryTransactions
    },
    assertions: {
      emergencyPauseRestoredExactFormerState: true,
      adapterRevocationBlockedGraduationAtomically: true,
      permissionlessGraduationSucceededAfterRecovery: true,
      creationReopenedLast: true
    },
    passed: true
  }' >"$EVIDENCE_FILE"

cleanup_needed=0
trap - EXIT
echo "Meme V2 Localnet Launch recovery drill passed."
echo "Evidence: $EVIDENCE_FILE"
