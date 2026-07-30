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
Build an auditable Aptos multisig entry-function payload without using an
owner private key or submitting a transaction.

Usage:
  scripts/multisig-build-payload.sh package [options]
  scripts/multisig-build-payload.sh set-creation [options] --enabled <bool>
  scripts/multisig-build-payload.sh set-market [options] --market-id <u64> --enabled <bool>
  scripts/multisig-build-payload.sh set-integrator [options] --integrator <address> --enabled <bool>
  scripts/multisig-build-payload.sh claim-protocol-fee [options] --launch-id <u64> [--recipient <address>]
  scripts/multisig-build-payload.sh transfer-apt [options] --recipient <address> --amount <octas>
  scripts/multisig-build-payload.sh transfer-fa [options] --metadata <address> --recipient <address> --amount <raw>
  scripts/multisig-build-payload.sh claim-test-assets [options]

Common options:
  --multisig-address <addr>  Package publisher, admin, and Treasury address
  --network <local|devnet>   Network label recorded in the manifest
  --rest-url <url>           REST v1 endpoint recorded in the manifest
  --chain-id <number>        Bind payload evidence to an exact chain ID
  --output <path>            Output payload JSON; required
  --manifest <path>          Output manifest; defaults beside the payload

Package options:
  --skip-tests               Compile payload without running Move tests
  --allow-dirty              Allow a package payload from a dirty Git worktree

The payload is deterministic for the selected source and arguments. The
manifest records its SHA-256, source commit, network, chain ID, and function.
No owner profile or private key is read by this command.
EOF
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

normalize_address() {
  local value
  value="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  if [[ ! "$value" =~ ^0x[0-9a-f]{1,64}$ ]]; then
    echo "Invalid Aptos address: $1" >&2
    return 1
  fi
  printf '%s' "$value"
}

require_u64() {
  local label="$1"
  local value="$2"
  if [[ ! "$value" =~ ^(0|[1-9][0-9]*)$ ]] \
    || ((${#value} > 20)) \
    || ((${#value} == 20)) && [[ "$value" > "18446744073709551615" ]]; then
    echo "$label must be a u64 decimal integer." >&2
    exit 2
  fi
}

require_positive_u64() {
  require_u64 "$1" "$2"
  if [[ "$2" == "0" ]]; then
    echo "$1 must be greater than zero." >&2
    exit 2
  fi
}

require_bool() {
  case "$2" in
    true|false) ;;
    *) echo "$1 must be true or false." >&2; exit 2 ;;
  esac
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

NETWORK="local"
REST_URL=""
CHAIN_ID=""
MULTISIG_ADDRESS=""
OUTPUT_FILE=""
MANIFEST_FILE=""
SKIP_TESTS=0
ALLOW_DIRTY=0
ENABLED=""
MARKET_ID=""
INTEGRATOR=""
LAUNCH_ID=""
RECIPIENT=""
AMOUNT=""
METADATA=""

while (($# > 0)); do
  case "$1" in
    --network) NETWORK="${2:?Missing value for --network}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --chain-id) CHAIN_ID="${2:?Missing value for --chain-id}"; shift 2 ;;
    --multisig-address) MULTISIG_ADDRESS="${2:?Missing value for --multisig-address}"; shift 2 ;;
    --output) OUTPUT_FILE="${2:?Missing value for --output}"; shift 2 ;;
    --manifest) MANIFEST_FILE="${2:?Missing value for --manifest}"; shift 2 ;;
    --skip-tests) SKIP_TESTS=1; shift ;;
    --allow-dirty) ALLOW_DIRTY=1; shift ;;
    --enabled) ENABLED="${2:?Missing value for --enabled}"; shift 2 ;;
    --market-id) MARKET_ID="${2:?Missing value for --market-id}"; shift 2 ;;
    --integrator) INTEGRATOR="${2:?Missing value for --integrator}"; shift 2 ;;
    --launch-id) LAUNCH_ID="${2:?Missing value for --launch-id}"; shift 2 ;;
    --recipient) RECIPIENT="${2:?Missing value for --recipient}"; shift 2 ;;
    --amount) AMOUNT="${2:?Missing value for --amount}"; shift 2 ;;
    --metadata) METADATA="${2:?Missing value for --metadata}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$COMMAND" in
  package|set-creation|set-market|set-integrator|claim-protocol-fee|transfer-apt|transfer-fa|claim-test-assets) ;;
  *) echo "Unknown payload command: $COMMAND" >&2; usage >&2; exit 2 ;;
esac

case "$NETWORK" in
  local) REST_URL="${REST_URL:-http://127.0.0.1:8080/v1}" ;;
  devnet) REST_URL="${REST_URL:-https://api.devnet.aptoslabs.com/v1}" ;;
  *) echo "Unsupported network: $NETWORK" >&2; exit 2 ;;
esac
REST_URL="${REST_URL%/}"

if [[ -z "$MULTISIG_ADDRESS" || -z "$OUTPUT_FILE" ]]; then
  echo "--multisig-address and --output are required." >&2
  exit 2
fi

require_command jq
require_command shasum
MULTISIG_ADDRESS="$(normalize_address "$MULTISIG_ADDRESS")"
MANIFEST_FILE="${MANIFEST_FILE:-${OUTPUT_FILE%.json}.manifest.json}"
SOURCE_DIRTY=false
if [[ -n "$(git -C "$REPO_ROOT" status --porcelain -- "$PROJECT_DIR")" ]]; then
  SOURCE_DIRTY=true
fi
mkdir -p "$(dirname "$OUTPUT_FILE")" "$(dirname "$MANIFEST_FILE")"
OUTPUT_DIR="$(cd "$(dirname "$OUTPUT_FILE")" && pwd)"
MANIFEST_DIR="$(cd "$(dirname "$MANIFEST_FILE")" && pwd)"
if [[ "$OUTPUT_DIR" != "$MANIFEST_DIR" ]]; then
  echo "Payload and manifest must be written to the same directory." >&2
  exit 2
fi

if [[ -z "$CHAIN_ID" ]]; then
  require_command curl
  ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
    echo "Unable to read chain ID from $REST_URL; pass --chain-id for offline use." >&2
    exit 1
  }
  CHAIN_ID="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
fi
if [[ ! "$CHAIN_ID" =~ ^[1-9][0-9]*$ ]] || ((CHAIN_ID > 255)); then
  echo "--chain-id must be an integer between 1 and 255." >&2
  exit 2
fi

FUNCTION_ID=""
ARGS_JSON='[]'
KIND="admin"

case "$COMMAND" in
  package)
    KIND="package"
    if [[ ! -x "$APTOS_BIN" ]]; then
      echo "Aptos CLI not found: $APTOS_BIN" >&2
      exit 1
    fi
    if [[ "$ALLOW_DIRTY" == "0" && "$SOURCE_DIRTY" == "true" ]]; then
      echo "Refusing to build a governance package payload from a dirty worktree." >&2
      echo "Commit reviewed changes or use --allow-dirty for a Localnet rehearsal." >&2
      exit 1
    fi
    named_addresses="aptos_clob_swap=$MULTISIG_ADDRESS,aptos_meme_launch_v2=$MULTISIG_ADDRESS"
    if [[ "$SKIP_TESTS" == "0" ]]; then
      "$APTOS_BIN" move test \
        --package-dir "$PROJECT_DIR" \
        --named-addresses "$named_addresses" \
        --skip-fetch-latest-git-deps
    fi
    rm -f "$OUTPUT_FILE"
    "$APTOS_BIN" move build-publish-payload \
      --package-dir "$PROJECT_DIR" \
      --named-addresses "$named_addresses" \
      --included-artifacts none \
      --skip-fetch-latest-git-deps \
      --json-output-file "$OUTPUT_FILE" \
      --assume-yes
    FUNCTION_ID="$(jq -er '.function_id | select(type == "string" and length > 0)' "$OUTPUT_FILE")"
    ;;
  set-creation)
    require_bool "--enabled" "$ENABLED"
    FUNCTION_ID="$MULTISIG_ADDRESS::meme_config::set_creation_enabled"
    ARGS_JSON="$(jq -cn --argjson enabled "$ENABLED" '[{"type":"bool","value":$enabled}]')"
    ;;
  set-market)
    require_u64 "--market-id" "$MARKET_ID"
    require_bool "--enabled" "$ENABLED"
    FUNCTION_ID="$MULTISIG_ADDRESS::swap_market_registry::set_market_enabled"
    ARGS_JSON="$(jq -cn --arg market "$MARKET_ID" --argjson enabled "$ENABLED" \
      '[{"type":"u64","value":$market},{"type":"bool","value":$enabled}]')"
    ;;
  set-integrator)
    require_bool "--enabled" "$ENABLED"
    INTEGRATOR="$(normalize_address "$INTEGRATOR")"
    FUNCTION_ID="$MULTISIG_ADDRESS::meme_market_adapter::set_integrator"
    ARGS_JSON="$(jq -cn --arg integrator "$INTEGRATOR" --argjson enabled "$ENABLED" \
      '[{"type":"address","value":$integrator},{"type":"bool","value":$enabled}]')"
    ;;
  claim-protocol-fee)
    require_u64 "--launch-id" "$LAUNCH_ID"
    RECIPIENT="$(normalize_address "${RECIPIENT:-$MULTISIG_ADDRESS}")"
    FUNCTION_ID="$MULTISIG_ADDRESS::meme_launchpad::claim_protocol_fee"
    ARGS_JSON="$(jq -cn --arg launch "$LAUNCH_ID" --arg recipient "$RECIPIENT" \
      '[{"type":"u64","value":$launch},{"type":"address","value":$recipient}]')"
    ;;
  transfer-apt)
    RECIPIENT="$(normalize_address "$RECIPIENT")"
    require_positive_u64 "--amount" "$AMOUNT"
    FUNCTION_ID="0x1::aptos_account::transfer"
    ARGS_JSON="$(jq -cn --arg recipient "$RECIPIENT" --arg amount "$AMOUNT" \
      '[{"type":"address","value":$recipient},{"type":"u64","value":$amount}]')"
    KIND="treasury"
    ;;
  transfer-fa)
    METADATA="$(normalize_address "$METADATA")"
    RECIPIENT="$(normalize_address "$RECIPIENT")"
    require_positive_u64 "--amount" "$AMOUNT"
    FUNCTION_ID="0x1::aptos_account::transfer_fungible_assets"
    ARGS_JSON="$(jq -cn --arg metadata "$METADATA" --arg recipient "$RECIPIENT" --arg amount "$AMOUNT" \
      '[{"type":"address","value":$metadata},{"type":"address","value":$recipient},{"type":"u64","value":$amount}]')"
    KIND="treasury"
    ;;
  claim-test-assets)
    if [[ "$NETWORK" != "local" ]]; then
      echo "claim-test-assets is restricted to Localnet." >&2
      exit 2
    fi
    FUNCTION_ID="$MULTISIG_ADDRESS::test_faucet::claim"
    KIND="localnet-test"
    ;;
esac

if [[ "$COMMAND" != "package" ]]; then
  jq -n \
    --arg function_id "$FUNCTION_ID" \
    --argjson args "$ARGS_JSON" \
    '{function_id: $function_id, type_args: [], args: $args}' >"$OUTPUT_FILE"
fi

jq -e '
  (.function_id | type == "string" and length > 0)
  and (.type_args | type == "array")
  and (.args | type == "array")
' "$OUTPUT_FILE" >/dev/null

PAYLOAD_SHA256="$(shasum -a 256 "$OUTPUT_FILE" | awk '{print $1}')"
GIT_COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || printf 'unknown')"
jq -n \
  --arg kind "$KIND" \
  --arg action "$COMMAND" \
  --arg network "$NETWORK" \
  --argjson chainId "$CHAIN_ID" \
  --arg restUrl "$REST_URL" \
  --arg multisigAddress "$MULTISIG_ADDRESS" \
  --arg payloadFile "$(basename "$OUTPUT_FILE")" \
  --arg payloadSha256 "$PAYLOAD_SHA256" \
  --arg functionId "$FUNCTION_ID" \
  --arg gitCommit "$GIT_COMMIT" \
  --argjson dirty "$SOURCE_DIRTY" \
  '{
    schemaVersion: 1,
    kind: $kind,
    action: $action,
    network: $network,
    chainId: $chainId,
    restUrl: $restUrl,
    multisigAddress: $multisigAddress,
    payloadFile: $payloadFile,
    payloadSha256: $payloadSha256,
    functionId: $functionId,
    source: { gitCommit: $gitCommit, dirty: $dirty }
  }' >"$MANIFEST_FILE"

printf '%s  %s\n' "$PAYLOAD_SHA256" "$(basename "$OUTPUT_FILE")" >"$OUTPUT_FILE.sha256"

echo "Multisig payload ready."
echo "  Action: $COMMAND"
echo "  Function: $FUNCTION_ID"
echo "  Multisig: $MULTISIG_ADDRESS"
echo "  Network: $NETWORK (chain $CHAIN_ID)"
echo "  Payload: $OUTPUT_FILE"
echo "  SHA-256: $PAYLOAD_SHA256"
echo "  Manifest: $MANIFEST_FILE"
