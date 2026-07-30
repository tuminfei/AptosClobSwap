#!/usr/bin/env bash

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"
APTOS_BIN="${APTOS_BIN:-$REPO_ROOT/target/release/aptos}"
REST_URL="${APTOS_LOCAL_REST_URL:-http://127.0.0.1:8080/v1}"
FAUCET_URL="${APTOS_LOCAL_FAUCET_URL:-http://127.0.0.1:8081}"
OWNER_FUND_AMOUNT="${MULTISIG_REHEARSAL_OWNER_FUND_AMOUNT:-5000000000}"
MULTISIG_FUND_AMOUNT="${MULTISIG_REHEARSAL_TREASURY_FUND_AMOUNT:-100000000}"
APT_TRANSFER_AMOUNT="${MULTISIG_REHEARSAL_APT_TRANSFER_AMOUNT:-1000000}"
FA_TRANSFER_AMOUNT="${MULTISIG_REHEARSAL_FA_TRANSFER_AMOUNT:-1000}"
RUN_MOVE_TESTS=0
START_LOCALNET=1

usage() {
  cat <<'EOF'
Run a complete 3-of-5 Aptos multisig rehearsal on Localnet.

Usage:
  scripts/multisig-localnet-rehearsal.sh [--no-start] [--run-move-tests]

The rehearsal creates five isolated, Localnet-only Owner profiles, creates a
3-of-5 native multisig, publishes this Move package from the multisig address,
tests an admin action, transfers APT and a test fungible asset, restores the
admin setting, and writes a private-key-free evidence.json.

Options:
  --no-start          Require an already-running Localnet
  --run-move-tests    Run Move tests before building the publication payload

Private keys are deterministic test keys stored under .localnet and must never
be reused on Devnet, Testnet, or Mainnet.
EOF
}

while (($# > 0)); do
  case "$1" in
    --no-start) START_LOCALNET=0; shift ;;
    --run-move-tests) RUN_MOVE_TESTS=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

for command in curl jq shasum; do
  command -v "$command" >/dev/null 2>&1 || {
    echo "Required command not found: $command" >&2
    exit 1
  }
done
if [[ ! -x "$APTOS_BIN" ]]; then
  echo "Aptos CLI not found: $APTOS_BIN" >&2
  exit 1
fi

if [[ "$START_LOCALNET" == "1" ]]; then
  "$SCRIPT_DIR/localnet-start.sh"
fi
curl -fsS --max-time 5 "$REST_URL" >/dev/null || {
  echo "Localnet REST endpoint is unavailable: $REST_URL" >&2
  exit 1
}
curl -sS --max-time 5 -o /dev/null "$FAUCET_URL" || {
  echo "Localnet Faucet is unavailable: $FAUCET_URL" >&2
  exit 1
}

RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_DIR="$PROJECT_DIR/.localnet/multisig-rehearsal-$RUN_ID"
OWNERS_DIR="$RUN_DIR/owners"
PAYLOADS_DIR="$RUN_DIR/payloads"
ACTIONS_FILE="$RUN_DIR/actions.ndjson"
mkdir -p "$OWNERS_DIR" "$PAYLOADS_DIR"
printf '%s\n' "$RUN_DIR" >"$PROJECT_DIR/.localnet/multisig-rehearsal-latest"

view_call() {
  local function_id="$1"
  shift
  local arguments
  arguments="$(jq -cn --args '$ARGS.positional' "$@")"
  curl -fsS --max-time 15 \
    -H 'content-type: application/json' \
    -d "$(jq -cn --arg function "$function_id" --argjson arguments "$arguments" \
      '{function:$function,type_arguments:[],arguments:$arguments}')" \
    "$REST_URL/view"
}

owner_cli() {
  local owner_number="$1"
  shift
  (
    cd "$OWNERS_DIR/owner-$owner_number"
    "$APTOS_BIN" "$@"
  )
}

owner_address() {
  local owner_number="$1"
  owner_cli "$owner_number" config show-profiles \
    --profile "multisig-owner-$owner_number" |
    jq -er --arg profile "multisig-owner-$owner_number" \
      '.Result[$profile].account | "0x" + ltrimstr("0x")'
}

transaction_hash_from_log() {
  sed -n 's/.*"transaction_hash": "\(0x[0-9a-f]\{64\}\)".*/\1/p' "$1" | tail -n 1
}

can_be_executed() {
  local value
  value="$(
    view_call "0x1::multisig_account::can_be_executed" "$MULTISIG_ADDRESS" "$1" |
      jq -r '.[0]'
  )"
  case "$value" in
    true|false) printf '%s\n' "$value" ;;
    *) echo "Unexpected can_be_executed response: $value" >&2; return 1 ;;
  esac
}

run_multisig_action() {
  local action="$1"
  local manifest="$2"
  local sequence
  local one_vote
  local two_votes
  local three_votes
  local propose_log="$RUN_DIR/$action-propose.log"
  local approve_two_log="$RUN_DIR/$action-approve-owner2.log"
  local approve_three_log="$RUN_DIR/$action-approve-owner3.log"
  local execute_log="$RUN_DIR/$action-execute.log"

  sequence="$(view_call "0x1::multisig_account::next_sequence_number" \
    "$MULTISIG_ADDRESS" | jq -er '.[0]')"
  echo "Proposing $action as multisig sequence $sequence..."
  "$SCRIPT_DIR/multisig-proposal.sh" propose \
    --manifest "$manifest" \
    --profile multisig-owner-1 \
    --profile-dir "$OWNERS_DIR/owner-1" \
    --submit | tee "$propose_log"
  one_vote="$(can_be_executed "$sequence")"

  "$SCRIPT_DIR/multisig-proposal.sh" approve \
    --manifest "$manifest" \
    --sequence "$sequence" \
    --profile multisig-owner-2 \
    --profile-dir "$OWNERS_DIR/owner-2" \
    --submit | tee "$approve_two_log"
  two_votes="$(can_be_executed "$sequence")"

  "$SCRIPT_DIR/multisig-proposal.sh" approve \
    --manifest "$manifest" \
    --sequence "$sequence" \
    --profile multisig-owner-3 \
    --profile-dir "$OWNERS_DIR/owner-3" \
    --submit | tee "$approve_three_log"
  three_votes="$(can_be_executed "$sequence")"

  if [[ "$one_vote" != "false" || "$two_votes" != "false" || "$three_votes" != "true" ]]; then
    echo "Unexpected 3-of-5 threshold state for $action." >&2
    exit 1
  fi

  "$SCRIPT_DIR/multisig-proposal.sh" execute \
    --manifest "$manifest" \
    --sequence "$sequence" \
    --profile multisig-owner-3 \
    --profile-dir "$OWNERS_DIR/owner-3" \
    --submit | tee "$execute_log"

  jq -cn \
    --arg action "$action" \
    --arg sequence "$sequence" \
    --arg payloadSha256 "$(jq -er '.payloadSha256' "$manifest")" \
    --arg proposeHash "$(transaction_hash_from_log "$propose_log")" \
    --arg owner2ApprovalHash "$(transaction_hash_from_log "$approve_two_log")" \
    --arg owner3ApprovalHash "$(transaction_hash_from_log "$approve_three_log")" \
    --arg executeHash "$(transaction_hash_from_log "$execute_log")" \
    --argjson oneApprovalExecutable "$one_vote" \
    --argjson twoApprovalsExecutable "$two_votes" \
    --argjson threeApprovalsExecutable "$three_votes" \
    '{
      action: $action,
      sequence: $sequence,
      payloadSha256: $payloadSha256,
      transactionHashes: {
        propose: $proposeHash,
        owner2Approval: $owner2ApprovalHash,
        owner3Approval: $owner3ApprovalHash,
        execute: $executeHash
      },
      threshold: {
        oneApprovalExecutable: $oneApprovalExecutable,
        twoApprovalsExecutable: $twoApprovalsExecutable,
        threeApprovalsExecutable: $threeApprovalsExecutable
      }
    }' >>"$ACTIONS_FILE"
}

build_payload() {
  local action="$1"
  shift
  local action_dir="$PAYLOADS_DIR/$action"
  mkdir -p "$action_dir"
  "$SCRIPT_DIR/multisig-build-payload.sh" "$@" \
    --network local \
    --rest-url "$REST_URL" \
    --chain-id "$CHAIN_ID" \
    --multisig-address "$MULTISIG_ADDRESS" \
    --output "$action_dir/payload.json" \
    --manifest "$action_dir/manifest.json"
}

echo "Creating five isolated Localnet Owner profiles..."
OWNER_ADDRESSES=()
for owner_number in 1 2 3 4 5; do
  owner_dir="$OWNERS_DIR/owner-$owner_number"
  profile="multisig-owner-$owner_number"
  seed="$(printf '%s' "$RUN_ID-owner-$owner_number" | shasum -a 256 | awk '{print $1}')"
  mkdir -p "$owner_dir"
  (
    cd "$owner_dir"
    "$APTOS_BIN" init \
      --network custom \
      --rest-url "$REST_URL" \
      --faucet-url "$FAUCET_URL" \
      --profile "$profile" \
      --random-seed "$seed" \
      --assume-yes \
      </dev/null
  ) >"$RUN_DIR/owner-$owner_number-init.log"
  address="$(owner_address "$owner_number")"
  OWNER_ADDRESSES+=("$address")
  "$APTOS_BIN" account fund-with-faucet \
    --account "$address" \
    --amount "$OWNER_FUND_AMOUNT" \
    --faucet-url "$FAUCET_URL" \
    --url "$REST_URL" >/dev/null
done

echo "Creating native 3-of-5 multisig..."
additional_owners=(
  "${OWNER_ADDRESSES[1]}"
  "${OWNER_ADDRESSES[2]}"
  "${OWNER_ADDRESSES[3]}"
  "${OWNER_ADDRESSES[4]}"
)
owner_cli 1 multisig create \
  --profile multisig-owner-1 \
  --url "$REST_URL" \
  --additional-owners "${additional_owners[@]}" \
  --num-signatures-required 3 \
  --assume-yes | tee "$RUN_DIR/create-multisig.log"
MULTISIG_ADDRESS="$(
  sed -n 's/.*"multisig_address": "\([0-9a-f]\{64\}\)".*/0x\1/p' \
    "$RUN_DIR/create-multisig.log" | tail -n 1
)"
if [[ -z "$MULTISIG_ADDRESS" ]]; then
  echo "Unable to read the created multisig address." >&2
  exit 1
fi
CHAIN_ID="$(curl -fsS "$REST_URL" | jq -er '.chain_id')"

package_args=(package --skip-tests --allow-dirty)
if [[ "$RUN_MOVE_TESTS" == "1" ]]; then
  package_args=(package --allow-dirty)
fi
build_payload package "${package_args[@]}"
run_multisig_action package "$PAYLOADS_DIR/package/manifest.json"
curl -fsS "$REST_URL/accounts/$MULTISIG_ADDRESS/module/swap_router" \
  >"$RUN_DIR/swap-router-module.json"

build_payload set-creation-true set-creation --enabled true
run_multisig_action set-creation-true \
  "$PAYLOADS_DIR/set-creation-true/manifest.json"
CREATION_ENABLED="$(
  view_call "$MULTISIG_ADDRESS::meme_config::creation_enabled" | jq -er '.[0]'
)"
[[ "$CREATION_ENABLED" == "true" ]]

"$APTOS_BIN" account fund-with-faucet \
  --account "$MULTISIG_ADDRESS" \
  --amount "$MULTISIG_FUND_AMOUNT" \
  --faucet-url "$FAUCET_URL" \
  --url "$REST_URL" >/dev/null
OWNER5_APT_BEFORE="$(
  curl -fsS "$REST_URL/accounts/${OWNER_ADDRESSES[4]}/balance/0x1::aptos_coin::AptosCoin"
)"
build_payload transfer-apt transfer-apt \
  --recipient "${OWNER_ADDRESSES[4]}" \
  --amount "$APT_TRANSFER_AMOUNT"
run_multisig_action transfer-apt "$PAYLOADS_DIR/transfer-apt/manifest.json"
OWNER5_APT_AFTER="$(
  curl -fsS "$REST_URL/accounts/${OWNER_ADDRESSES[4]}/balance/0x1::aptos_coin::AptosCoin"
)"
if ((OWNER5_APT_AFTER - OWNER5_APT_BEFORE != APT_TRANSFER_AMOUNT)); then
  echo "APT Treasury balance delta did not match the requested transfer." >&2
  exit 1
fi

build_payload claim-test-assets claim-test-assets
run_multisig_action claim-test-assets \
  "$PAYLOADS_DIR/claim-test-assets/manifest.json"
ASSET_ADDRESSES="$(
  view_call "$MULTISIG_ADDRESS::test_faucet::asset_addresses"
)"
BASE_ASSET="$(jq -er '.[0]' <<<"$ASSET_ADDRESSES")"
OWNER5_FA_BEFORE="$(
  view_call "$MULTISIG_ADDRESS::test_faucet::balances" "${OWNER_ADDRESSES[4]}" |
    jq -er '.[0]'
)"
build_payload transfer-fa transfer-fa \
  --metadata "$BASE_ASSET" \
  --recipient "${OWNER_ADDRESSES[4]}" \
  --amount "$FA_TRANSFER_AMOUNT"
run_multisig_action transfer-fa "$PAYLOADS_DIR/transfer-fa/manifest.json"
OWNER5_FA_AFTER="$(
  view_call "$MULTISIG_ADDRESS::test_faucet::balances" "${OWNER_ADDRESSES[4]}" |
    jq -er '.[0]'
)"
if ((OWNER5_FA_AFTER - OWNER5_FA_BEFORE != FA_TRANSFER_AMOUNT)); then
  echo "FA Treasury balance delta did not match the requested transfer." >&2
  exit 1
fi

build_payload set-creation-false set-creation --enabled false
run_multisig_action set-creation-false \
  "$PAYLOADS_DIR/set-creation-false/manifest.json"
FINAL_CREATION_ENABLED="$(
  view_call "$MULTISIG_ADDRESS::meme_config::creation_enabled" | jq -r '.[0]'
)"
[[ "$FINAL_CREATION_ENABLED" == "false" ]]

OWNERS_JSON="$(jq -cn --args '$ARGS.positional' "${OWNER_ADDRESSES[@]}")"
ACTIONS_JSON="$(jq -s '.' "$ACTIONS_FILE")"
jq -n \
  --arg schemaVersion "1" \
  --arg completedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --argjson chainId "$CHAIN_ID" \
  --arg restUrl "$REST_URL" \
  --arg multisigAddress "$MULTISIG_ADDRESS" \
  --arg createMultisigHash "$(transaction_hash_from_log "$RUN_DIR/create-multisig.log")" \
  --argjson owners "$OWNERS_JSON" \
  --argjson actions "$ACTIONS_JSON" \
  --arg baseAsset "$BASE_ASSET" \
  --arg owner5AptBefore "$OWNER5_APT_BEFORE" \
  --arg owner5AptAfter "$OWNER5_APT_AFTER" \
  --arg aptTransferAmount "$APT_TRANSFER_AMOUNT" \
  --arg owner5FaBefore "$OWNER5_FA_BEFORE" \
  --arg owner5FaAfter "$OWNER5_FA_AFTER" \
  --arg faTransferAmount "$FA_TRANSFER_AMOUNT" \
  --argjson finalCreationEnabled "$FINAL_CREATION_ENABLED" \
  '{
    schemaVersion: ($schemaVersion | tonumber),
    completedAt: $completedAt,
    network: "local",
    chainId: $chainId,
    restUrl: $restUrl,
    multisig: {
      address: $multisigAddress,
      threshold: 3,
      ownerCount: 5,
      owners: $owners,
      createTransactionHash: $createMultisigHash
    },
    actions: $actions,
    assertions: {
      packagePublished: true,
      aptTreasury: {
        recipientBalanceBefore: $owner5AptBefore,
        recipientBalanceAfter: $owner5AptAfter,
        delta: $aptTransferAmount
      },
      fungibleAssetTreasury: {
        metadata: $baseAsset,
        recipientBalanceBefore: $owner5FaBefore,
        recipientBalanceAfter: $owner5FaAfter,
        delta: $faTransferAmount
      },
      creationEnabledRestored: $finalCreationEnabled
    }
  }' >"$RUN_DIR/evidence.json"

echo "Localnet multisig rehearsal passed."
echo "  Multisig: $MULTISIG_ADDRESS"
echo "  Evidence: $RUN_DIR/evidence.json"
echo "  Local-only Owner profiles: $OWNERS_DIR"
