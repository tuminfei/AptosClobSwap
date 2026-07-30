#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"
# shellcheck source=devnet-network.sh
source "$SCRIPT_DIR/devnet-network.sh"

if [[ -n "${APTOS_BIN:-}" ]]; then
  APTOS_BIN="$APTOS_BIN"
elif [[ -x "$REPO_ROOT/target/release/aptos" ]]; then
  APTOS_BIN="$REPO_ROOT/target/release/aptos"
else
  APTOS_BIN="$REPO_ROOT/target/debug/aptos"
fi

REST_URL="${APTOS_DEVNET_REST_URL:-https://api.devnet.aptoslabs.com/v1}"
FAUCET_URL="${APTOS_DEVNET_FAUCET_URL:-https://faucet.devnet.aptoslabs.com}"
PROFILE="${APTOS_DEVNET_PROFILE:-aptos-clob-swap-devnet}"
DEVNET_DIR="${APTOS_DEVNET_DIR:-$PROJECT_DIR/.devnet}"
PROFILE_DIR="${APTOS_DEVNET_PROFILE_DIR:-$DEVNET_DIR/deployer}"
DEPLOYMENT_FILE="${APTOS_DEVNET_DEPLOYMENT_FILE:-$DEVNET_DIR/deployment.json}"
PRIVATE_KEY_FILE="${APTOS_DEVNET_PRIVATE_KEY_FILE:-}"
CANARY_CONFIG_FILE="${APTOS_DEVNET_CANARY_CONFIG:-$PROJECT_DIR/config/meme-v2.devnet-canary.json}"
AUDIT_MANIFEST_FILE="${APTOS_DEVNET_AUDIT_MANIFEST:-$PROJECT_DIR/.audit/meme-v2-security-manifest.json}"
AUDIT_ATTESTATION_FILE="${APTOS_DEVNET_AUDIT_ATTESTATION:-$PROJECT_DIR/.release/meme-v2-audit-attestation.json}"
AUDIT_FINDINGS_FILE="${APTOS_DEVNET_AUDIT_FINDINGS:-$PROJECT_DIR/.release/meme-v2-audit-findings.json}"
AUDIT_HANDOFF_ROOT="${APTOS_DEVNET_AUDIT_HANDOFF_ROOT:-$PROJECT_DIR/.audit/handoff}"
FUND_ACCOUNT=1
CHECK_ONLY=0
SKIP_AUDIT=0

usage() {
  cat <<'EOF'
Publish Aptos CLOB Swap to Aptos Devnet after validating its framework ABIs.

Usage:
  scripts/devnet-deploy.sh [options]

Options:
  --check-only               Check Devnet chain ID and required 0x5/0x7 ABIs only
  --skip-audit               DANGER: skip audit admission for Devnet publication
  --profile <name>           Aptos CLI profile (default: aptos-clob-swap-devnet)
  --profile-dir <path>       Directory containing .aptos/config.yaml
  --private-key-file <path>  Import a private key when creating a new profile
  --rest-url <url>           Devnet REST v1 endpoint
  --faucet-url <url>         Devnet Faucet endpoint
  --deployment <path>        Output deployment JSON path
  --canary-config <path>     Restricted Meme V2 Devnet configuration
  --audit-manifest <path>    Clean Move audit manifest
  --audit-attestation <path> Independent auditor attestation
  --audit-findings <path>    Final itemized audit findings register
  --audit-handoff-root <p>   Root containing frozen audit handoffs
  --no-fund                  Do not request Devnet APT from the Faucet
  -h, --help                 Show this help

Environment overrides:
  APTOS_BIN, APTOS_DEVNET_REST_URL, APTOS_DEVNET_FAUCET_URL,
  APTOS_DEVNET_PROFILE, APTOS_DEVNET_PROFILE_DIR,
  APTOS_DEVNET_PRIVATE_KEY_FILE, APTOS_DEVNET_DEPLOYMENT_FILE,
  APTOS_DEVNET_CANARY_CONFIG, APTOS_DEVNET_AUDIT_MANIFEST,
  APTOS_DEVNET_AUDIT_ATTESTATION, APTOS_DEVNET_AUDIT_FINDINGS,
  APTOS_DEVNET_AUDIT_HANDOFF_ROOT,
  APTOS_DEVNET_CHAIN_ID,
  APTOS_DEVNET_FUND_AMOUNT, APTOS_DEVNET_GAS_PRICE, APTOS_DEVNET_MAX_GAS,
  FAUCET_AUTH_TOKEN, NODE_API_KEY
EOF
}

while (($# > 0)); do
  case "$1" in
    --check-only) CHECK_ONLY=1; shift ;;
    --skip-audit) SKIP_AUDIT=1; shift ;;
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --private-key-file) PRIVATE_KEY_FILE="${2:?Missing value for --private-key-file}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --faucet-url) FAUCET_URL="${2:?Missing value for --faucet-url}"; shift 2 ;;
    --deployment) DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --canary-config) CANARY_CONFIG_FILE="${2:?Missing value for --canary-config}"; shift 2 ;;
    --audit-manifest) AUDIT_MANIFEST_FILE="${2:?Missing value for --audit-manifest}"; shift 2 ;;
    --audit-attestation) AUDIT_ATTESTATION_FILE="${2:?Missing value for --audit-attestation}"; shift 2 ;;
    --audit-findings) AUDIT_FINDINGS_FILE="${2:?Missing value for --audit-findings}"; shift 2 ;;
    --audit-handoff-root) AUDIT_HANDOFF_ROOT="${2:?Missing value for --audit-handoff-root}"; shift 2 ;;
    --no-fund) FUND_ACCOUNT=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ "$CHECK_ONLY" == "1" && "$SKIP_AUDIT" == "1" ]]; then
  echo "--skip-audit is not applicable with --check-only." >&2
  exit 2
fi

REST_URL="${REST_URL%/}"
FAUCET_URL="${FAUCET_URL%/}"

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

ensure_aptos_cli() {
  if [[ ! -x "$APTOS_BIN" ]]; then
    echo "Building Aptos CLI..."
    (cd "$REPO_ROOT" && cargo build -p aptos)
  fi
}

require_command curl
require_command jq
require_command node

if [[ "$CHECK_ONLY" == "0" ]]; then
  if [[ "$SKIP_AUDIT" == "1" ]]; then
    echo "WARNING: publishing an unaudited Devnet package (--skip-audit)." >&2
  else
    echo "Checking offline Meme V2 Devnet release admission..."
    admission_command=(
      node "$PROJECT_DIR/offchain/scripts/check-meme-v2-canary-admission.js"
      --project-dir "$PROJECT_DIR"
      --canary-config "$CANARY_CONFIG_FILE"
      --audit-manifest "$AUDIT_MANIFEST_FILE"
      --audit-attestation "$AUDIT_ATTESTATION_FILE"
      --audit-findings "$AUDIT_FINDINGS_FILE"
      --audit-handoff-root "$AUDIT_HANDOFF_ROOT"
      --json
    )
    if ! admission_report="$("${admission_command[@]}")"; then
      if [[ -n "$admission_report" ]]; then
        printf '%s\n' "$admission_report" >&2
      fi
      echo "Devnet publication blocked before network, profile, or signer access." >&2
      exit 1
    fi
  fi
fi

echo "Checking Aptos Devnet endpoint: $REST_URL"
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
  echo "Unable to reach Aptos Devnet REST endpoint: $REST_URL" >&2
  exit 1
}
chain_id="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
resolve_devnet_chain_id "$REST_URL" "$chain_id"

if ! node "$PROJECT_DIR/offchain/scripts/check-network-deps.js" --url "$REST_URL"; then
  cat >&2 <<'EOF'

Devnet deployment is blocked before profile creation or transaction submission.
Aptos CLOB Swap requires the 0x5 AptosTrading and 0x7 AptosExperimental
market ABIs. Do not bypass this gate: a package with missing on-chain
dependencies cannot be published as a functional deployment.

Re-run the check later because Devnet framework packages can change.
See docs/devnet.md and docs/network-compatibility.md.
EOF
  exit 1
fi

if [[ "$CHECK_ONLY" == "1" ]]; then
  echo "Devnet dependency gate passed. No transaction was submitted."
  exit 0
fi

ensure_aptos_cli
mkdir -p "$PROFILE_DIR" "$(dirname "$DEPLOYMENT_FILE")"
chmod 700 "$PROFILE_DIR"

profile_exists=0
if [[ -f "$PROFILE_DIR/.aptos/config.yaml" ]]; then
  existing_profiles="$(cd "$PROFILE_DIR" && "$APTOS_BIN" config show-profiles 2>/dev/null || printf '{}')"
  if jq -e --arg profile "$PROFILE" '.Result[$profile] != null' <<<"$existing_profiles" >/dev/null; then
    profile_exists=1
  fi
fi

if [[ "$profile_exists" == "0" ]]; then
  echo "Creating isolated Devnet profile: $PROFILE"
  init_command=(
    "$APTOS_BIN" init
    --network custom
    --rest-url "$REST_URL"
    --faucet-url "$FAUCET_URL"
    --skip-faucet
    --profile "$PROFILE"
    --assume-yes
  )
  if [[ -n "$PRIVATE_KEY_FILE" ]]; then
    if [[ ! -f "$PRIVATE_KEY_FILE" ]]; then
      echo "Private key file not found: $PRIVATE_KEY_FILE" >&2
      exit 1
    fi
    init_command+=(--private-key-file "$PRIVATE_KEY_FILE")
  fi
  (cd "$PROFILE_DIR" && "${init_command[@]}")
elif [[ -n "$PRIVATE_KEY_FILE" ]]; then
  echo "Profile already exists; --private-key-file was not imported." >&2
fi

profile_json="$(cd "$PROFILE_DIR" && "$APTOS_BIN" config show-profiles --profile "$PROFILE")"
publisher_address="$(jq -r --arg profile "$PROFILE" '.Result[$profile].account // empty' <<<"$profile_json")"
has_private_key="$(jq -r --arg profile "$PROFILE" '.Result[$profile].has_private_key // false' <<<"$profile_json")"
if [[ -z "$publisher_address" || "$has_private_key" != "true" ]]; then
  echo "Profile $PROFILE must contain an account and private key." >&2
  exit 1
fi
publisher_address="0x${publisher_address#0x}"

if [[ "$FUND_ACCOUNT" == "1" ]]; then
  echo "Requesting Devnet APT for $publisher_address..."
  if ! (
    cd "$PROFILE_DIR"
    "$APTOS_BIN" account fund-with-faucet \
      --profile "$PROFILE" \
      --account "$publisher_address" \
      --amount "${APTOS_DEVNET_FUND_AMOUNT:-100000000}" \
      --faucet-url "$FAUCET_URL" \
      --url "$REST_URL"
  ); then
    echo "Devnet Faucet request failed. Fund $publisher_address manually or rerun with --no-fund." >&2
    exit 1
  fi
fi

apt_balance="$(curl -fsS --max-time 15 "$REST_URL/accounts/$publisher_address/balance/0x1::aptos_coin::AptosCoin" 2>/dev/null || printf '0')"
if ! [[ "$apt_balance" =~ ^[0-9]+$ ]] || [[ "$apt_balance" == "0" ]]; then
  echo "Publisher $publisher_address has no Devnet APT for gas." >&2
  echo "Fund it with the official Devnet Faucet, then rerun with --no-fund." >&2
  exit 1
fi

echo "Compiling and testing Aptos CLOB Swap for $publisher_address..."
named_addresses="aptos_clob_swap=$publisher_address,aptos_meme_launch_v2=$publisher_address"
"$APTOS_BIN" move compile \
  --package-dir "$PROJECT_DIR" \
  --named-addresses "$named_addresses" \
  --skip-fetch-latest-git-deps
"$APTOS_BIN" move test \
  --package-dir "$PROJECT_DIR" \
  --named-addresses "$named_addresses" \
  --skip-fetch-latest-git-deps

echo "Publishing Aptos CLOB Swap to Devnet..."
(
  cd "$PROFILE_DIR"
  publish_command=(
    "$APTOS_BIN" move publish
    --package-dir "$PROJECT_DIR"
    --named-addresses "$named_addresses"
    --profile "$PROFILE"
    --url "$REST_URL"
    --included-artifacts none
    --skip-fetch-latest-git-deps
    --expiration-secs 120
    --connection-timeout-secs 120
    --assume-yes
  )
  if [[ -n "${APTOS_DEVNET_GAS_PRICE:-}" ]]; then
    publish_command+=(--gas-unit-price "$APTOS_DEVNET_GAS_PRICE")
  fi
  if [[ -n "${APTOS_DEVNET_MAX_GAS:-}" ]]; then
    publish_command+=(--max-gas "$APTOS_DEVNET_MAX_GAS")
  fi
  "${publish_command[@]}"
)

for module in \
  swap_market_registry token_factory swap_vault swap_math \
  swap_clearinghouse swap_router swap_events test_faucet \
  meme_market_adapter meme_config meme_curve_math meme_events \
  meme_graduation_math meme_launchpad meme_registry meme_status; do
  curl -fsS --max-time 15 "$REST_URL/accounts/$publisher_address/module/$module" >/dev/null || {
    echo "Published module verification failed: $module" >&2
    exit 1
  }
done

view_payload="$(jq -nc --arg function "$publisher_address::swap_market_registry::market_count" \
  '{function: $function, type_arguments: [], arguments: []}')"
market_count="$(curl -fsS --max-time 15 -X POST "$REST_URL/view" \
  -H 'Content-Type: application/json' -d "$view_payload" | jq -r '.[0]')"
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")"
ledger_version="$(jq -r '.ledger_version' <<<"$ledger_info")"

deployment_tmp="$DEPLOYMENT_FILE.tmp"
jq -n \
  --arg moduleAddress "$publisher_address" \
  --arg restUrl "$REST_URL" \
  --arg faucetUrl "$FAUCET_URL" \
  --arg profile "$PROFILE" \
  --arg ledgerVersion "$ledger_version" \
  --arg marketCount "$market_count" \
  --argjson chainId "$DEVNET_CHAIN_ID" \
  --argjson auditSkipped "$([[ "$SKIP_AUDIT" == "1" ]] && echo true || echo false)" \
  '{
    configured: true,
    network: "devnet",
    moduleAddress: $moduleAddress,
    restUrl: $restUrl,
    faucetUrl: $faucetUrl,
    chainId: $chainId,
    ledgerVersion: $ledgerVersion,
    profile: $profile,
    auditSkipped: $auditSkipped,
    marketCount: $marketCount,
    markets: []
  }' >"$deployment_tmp"
mv "$deployment_tmp" "$DEPLOYMENT_FILE"

echo "Devnet deployment is ready."
echo "  Module address: $publisher_address"
echo "  Publisher APT balance: $apt_balance octas"
echo "  Existing markets: $market_count"
echo "  Audit skipped: $([[ "$SKIP_AUDIT" == "1" ]] && echo true || echo false)"
echo "  Deployment config: $DEPLOYMENT_FILE"
echo "  Explorer: https://explorer.aptoslabs.com/account/$publisher_address?network=devnet"
