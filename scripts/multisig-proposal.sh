#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"
if [[ -n "${APTOS_BIN:-}" ]]; then
  APTOS_BIN="$APTOS_BIN"
elif [[ -x "$REPO_ROOT/target/release/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/release/aptos"
else
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi

usage() {
  cat <<'EOF'
Operate one step of an Aptos multisig proposal from a reviewed payload manifest.

Usage:
  scripts/multisig-proposal.sh propose --manifest <json> --profile <name> --profile-dir <dir> [--store-hash-only] [--submit]
  scripts/multisig-proposal.sh verify  --manifest <json> --sequence <u64> --profile <name> --profile-dir <dir> [--submit]
  scripts/multisig-proposal.sh approve --manifest <json> --sequence <u64> --profile <name> --profile-dir <dir> [--submit]
  scripts/multisig-proposal.sh execute --manifest <json> --sequence <u64> --profile <name> --profile-dir <dir> [--hash-only] [--submit]

Options:
  --manifest <path>       Manifest from multisig-build-payload.sh
  --profile <name>        One Owner's isolated Aptos CLI profile
  --profile-dir <path>    Directory containing .aptos/config.yaml
  --rest-url <url>        Override the manifest endpoint; chain ID must still match
  --sequence <u64>        Exact multisig proposal sequence
  --store-hash-only       Propose only the payload hash
  --hash-only             Execute a hash-only proposal with the reviewed payload
  --submit                Run the command; default is a non-mutating command preview

approve always verifies the payload first. execute verifies the payload, checks
the requested proposal is at the queue head, and checks can_be_executed before
submitting. This script handles one Owner at a time and never automates quorum.
EOF
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

require_u64() {
  local value="$1"
  if [[ ! "$value" =~ ^(0|[1-9][0-9]*)$ ]] \
    || ((${#value} > 20)) \
    || ((${#value} == 20)) && [[ "$value" > "18446744073709551615" ]]; then
    echo "--sequence must be a u64 decimal integer." >&2
    exit 2
  fi
}

print_command() {
  printf '  '
  printf '%q ' "$@"
  printf '\n'
}

run_cli() {
  (
    cd "$PROFILE_DIR"
    "$@"
  )
}

verify_reviewed_payload() {
  local verify_output
  if ! verify_output="$(run_cli "${verify_command[@]}")"; then
    printf '%s\n' "$verify_output" >&2
    return 1
  fi
  if [[ "$(jq -r '.Result.Status // empty' <<<"$verify_output")" != "Transaction match" ]]; then
    printf '%s\n' "$verify_output" >&2
    echo "Reviewed payload does not match the on-chain proposal." >&2
    return 1
  fi
  echo "Payload verification: Transaction match"
}

view() {
  local function="$1"
  shift
  local args
  args="$(jq -cn --args '$ARGS.positional' "$@")"
  curl -fsS --max-time 15 \
    -H 'content-type: application/json' \
    -d "$(jq -cn --arg function "$function" --argjson arguments "$args" \
      '{function:$function,type_arguments:[],arguments:$arguments}')" \
    "$REST_URL/view"
}

if (($# == 0)); then
  usage >&2
  exit 2
fi
if [[ "$1" == "-h" || "$1" == "--help" ]]; then
  usage
  exit 0
fi

COMMAND="$1"
shift
case "$COMMAND" in
  propose|verify|approve|execute) ;;
  *) echo "Unknown proposal command: $COMMAND" >&2; usage >&2; exit 2 ;;
esac

MANIFEST_FILE=""
PROFILE=""
PROFILE_DIR=""
REST_URL=""
SEQUENCE=""
SUBMIT=0
STORE_HASH_ONLY=0
HASH_ONLY=0

while (($# > 0)); do
  case "$1" in
    --manifest) MANIFEST_FILE="${2:?Missing value for --manifest}"; shift 2 ;;
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --sequence) SEQUENCE="${2:?Missing value for --sequence}"; shift 2 ;;
    --submit) SUBMIT=1; shift ;;
    --store-hash-only) STORE_HASH_ONLY=1; shift ;;
    --hash-only) HASH_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

require_command jq
require_command shasum
if [[ ! -x "$APTOS_BIN" ]]; then
  echo "Aptos CLI not found: $APTOS_BIN" >&2
  exit 1
fi
if [[ -z "$MANIFEST_FILE" || ! -f "$MANIFEST_FILE" ]]; then
  echo "A readable --manifest is required." >&2
  exit 2
fi
if [[ -z "$PROFILE" || -z "$PROFILE_DIR" ]]; then
  echo "--profile and --profile-dir are required." >&2
  exit 2
fi
if [[ "$SUBMIT" == "1" && ! -f "$PROFILE_DIR/.aptos/config.yaml" ]]; then
  echo "Aptos profile config not found: $PROFILE_DIR/.aptos/config.yaml" >&2
  exit 1
fi
if [[ "$COMMAND" != "propose" ]]; then
  require_u64 "$SEQUENCE"
fi
if [[ "$COMMAND" != "propose" && "$STORE_HASH_ONLY" == "1" ]]; then
  echo "--store-hash-only is valid only for propose." >&2
  exit 2
fi
if [[ "$COMMAND" != "execute" && "$HASH_ONLY" == "1" ]]; then
  echo "--hash-only is valid only for execute." >&2
  exit 2
fi

MANIFEST_DIR="$(cd "$(dirname "$MANIFEST_FILE")" && pwd)"
PAYLOAD_NAME="$(jq -er '.payloadFile | select(type == "string" and length > 0)' "$MANIFEST_FILE")"
if [[ "$PAYLOAD_NAME" == /* ]]; then
  PAYLOAD_FILE="$PAYLOAD_NAME"
else
  PAYLOAD_FILE="$MANIFEST_DIR/$PAYLOAD_NAME"
fi
if [[ ! -f "$PAYLOAD_FILE" ]]; then
  echo "Payload referenced by manifest does not exist: $PAYLOAD_FILE" >&2
  exit 1
fi

MULTISIG_ADDRESS="$(jq -er '.multisigAddress | select(type == "string" and test("^0x[0-9a-fA-F]{1,64}$"))' "$MANIFEST_FILE")"
EXPECTED_SHA256="$(jq -er '.payloadSha256 | select(type == "string" and test("^[0-9a-f]{64}$"))' "$MANIFEST_FILE")"
CHAIN_ID="$(jq -er '.chainId | select(type == "number" and . >= 1 and . <= 255)' "$MANIFEST_FILE")"
REST_URL="${REST_URL:-$(jq -er '.restUrl | select(type == "string" and length > 0)' "$MANIFEST_FILE")}"
REST_URL="${REST_URL%/}"
ACTUAL_SHA256="$(shasum -a 256 "$PAYLOAD_FILE" | awk '{print $1}')"
if [[ "$ACTUAL_SHA256" != "$EXPECTED_SHA256" ]]; then
  echo "Payload SHA-256 mismatch." >&2
  echo "  expected: $EXPECTED_SHA256" >&2
  echo "  actual:   $ACTUAL_SHA256" >&2
  exit 1
fi

base=(
  "$APTOS_BIN"
  multisig
)
txn=(
  --profile "$PROFILE"
  --url "$REST_URL"
  --multisig-address "$MULTISIG_ADDRESS"
)
verify_command=(
  "${base[@]}" verify-proposal
  "${txn[@]}"
  --sequence-number "$SEQUENCE"
  --json-file "$PAYLOAD_FILE"
)

echo "Reviewed multisig operation:"
echo "  Command: $COMMAND"
echo "  Multisig: $MULTISIG_ADDRESS"
echo "  Chain ID: $CHAIN_ID"
echo "  REST: $REST_URL"
echo "  Payload SHA-256: $ACTUAL_SHA256"

case "$COMMAND" in
  propose)
    command=(
      "${base[@]}" create-transaction
      "${txn[@]}"
      --json-file "$PAYLOAD_FILE"
      --assume-yes
    )
    if [[ "$STORE_HASH_ONLY" == "1" ]]; then
      command+=(--store-hash-only)
    fi
    ;;
  verify)
    command=("${verify_command[@]}")
    ;;
  approve)
    command=(
      "${base[@]}" approve
      "${txn[@]}"
      --sequence-number "$SEQUENCE"
      --assume-yes
    )
    ;;
  execute)
    if [[ "$HASH_ONLY" == "1" ]]; then
      command=(
        "${base[@]}" execute-with-payload
        "${txn[@]}"
        --json-file "$PAYLOAD_FILE"
        --assume-yes
      )
    else
      command=(
        "${base[@]}" execute
        "${txn[@]}"
        --assume-yes
      )
    fi
    ;;
esac

if [[ "$SUBMIT" == "0" ]]; then
  echo "Dry run only. No transaction was submitted."
  if [[ "$COMMAND" == "approve" || "$COMMAND" == "execute" ]]; then
    echo "Payload verification:"
    print_command "${verify_command[@]}"
  fi
  if [[ "$COMMAND" == "execute" ]]; then
    echo "Execution preflight: require queue head $SEQUENCE and can_be_executed=true."
  fi
  echo "Requested command:"
  print_command "${command[@]}"
  echo "Rerun with --submit after independent review."
  exit 0
fi

require_command curl
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
  echo "Unable to reach REST endpoint: $REST_URL" >&2
  exit 1
}
OBSERVED_CHAIN_ID="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
if [[ "$OBSERVED_CHAIN_ID" != "$CHAIN_ID" ]]; then
  echo "Refusing operation: manifest chain ID $CHAIN_ID, endpoint chain ID ${OBSERVED_CHAIN_ID:-unknown}." >&2
  exit 1
fi

if [[ "$COMMAND" == "approve" || "$COMMAND" == "execute" ]]; then
  echo "Verifying reviewed payload against on-chain proposal $SEQUENCE..."
  verify_reviewed_payload
fi

if [[ "$COMMAND" == "verify" ]]; then
  verify_reviewed_payload
  exit 0
fi

if [[ "$COMMAND" == "execute" ]]; then
  last_resolved_json="$(view "0x1::multisig_account::last_resolved_sequence_number" "$MULTISIG_ADDRESS")"
  last_resolved="$(jq -er '.[0] | select(type == "string" and test("^(0|[1-9][0-9]*)$"))' <<<"$last_resolved_json")"
  expected_sequence="$((last_resolved + 1))"
  if [[ "$SEQUENCE" != "$expected_sequence" ]]; then
    echo "Refusing execution: queue head is $expected_sequence, requested $SEQUENCE." >&2
    exit 1
  fi
  executable_json="$(view "0x1::multisig_account::can_be_executed" "$MULTISIG_ADDRESS" "$SEQUENCE")"
  executable="$(jq -er '.[0] | select(type == "boolean")' <<<"$executable_json")"
  if [[ "$executable" != "true" ]]; then
    echo "Proposal $SEQUENCE has not reached executable state." >&2
    exit 1
  fi
fi

echo "Submitting one Owner operation..."
run_cli "${command[@]}"
