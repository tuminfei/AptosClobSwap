#!/usr/bin/env bash

set -euo pipefail
umask 077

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
PRIVATE_KEY_FILE="${APTOS_DEVNET_PRIVATE_KEY_FILE:-}"
ENV_FILE="${APTOS_DEVNET_ENV_FILE:-$DEVNET_DIR/profile.env}"
FUND_AMOUNT="${APTOS_DEVNET_FUND_AMOUNT:-100000000}"
FUND_ACCOUNT=1

usage() {
  cat <<'EOF'
Create or reuse an Aptos Devnet profile and ensure it has APT for gas.

Usage:
  scripts/devnet-init.sh [options]

Options:
  --profile <name>           Aptos CLI profile (default: aptos-clob-swap-devnet)
  --profile-dir <path>       Directory containing .aptos/config.yaml
  --private-key-file <path>  Import a private key when creating a new profile
  --rest-url <url>           Devnet REST v1 endpoint
  --faucet-url <url>         Devnet Faucet endpoint
  --fund-amount <octas>      Minimum balance and Faucet request (default: 100000000)
  --env-file <path>          Safe environment output (default: .devnet/profile.env)
  --no-fund                  Create/reuse the profile without requesting APT
  -h, --help                 Show this help

The script never prints the private key. Devnet profile files are stored under
the Git-ignored .devnet directory by default.
EOF
}

while (($# > 0)); do
  case "$1" in
    --profile) PROFILE="${2:?Missing value for --profile}"; shift 2 ;;
    --profile-dir) PROFILE_DIR="${2:?Missing value for --profile-dir}"; shift 2 ;;
    --private-key-file) PRIVATE_KEY_FILE="${2:?Missing value for --private-key-file}"; shift 2 ;;
    --rest-url) REST_URL="${2:?Missing value for --rest-url}"; shift 2 ;;
    --faucet-url) FAUCET_URL="${2:?Missing value for --faucet-url}"; shift 2 ;;
    --fund-amount) FUND_AMOUNT="${2:?Missing value for --fund-amount}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --no-fund) FUND_ACCOUNT=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if ! [[ "$FUND_AMOUNT" =~ ^[1-9][0-9]*$ ]]; then
  echo "Fund amount must be a positive integer in octas." >&2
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

account_balance() {
  curl -fsS --max-time 15 \
    "$REST_URL/accounts/$1/balance/0x1::aptos_coin::AptosCoin" 2>/dev/null \
    || printf '0'
}

require_command curl
require_command jq

echo "Checking Aptos Devnet endpoint: $REST_URL"
ledger_info="$(curl -fsS --max-time 15 "$REST_URL")" || {
  echo "Unable to reach Aptos Devnet REST endpoint: $REST_URL" >&2
  exit 1
}
chain_id="$(jq -r '.chain_id // empty' <<<"$ledger_info")"
resolve_devnet_chain_id "$REST_URL" "$chain_id"

ensure_aptos_cli
mkdir -p "$PROFILE_DIR" "$(dirname "$ENV_FILE")"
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
else
  echo "Reusing Devnet profile: $PROFILE"
  if [[ -n "$PRIVATE_KEY_FILE" ]]; then
    echo "Profile already exists; --private-key-file was not imported." >&2
  fi
fi

chmod 600 "$PROFILE_DIR/.aptos/config.yaml"
profile_json="$(cd "$PROFILE_DIR" && "$APTOS_BIN" config show-profiles --profile "$PROFILE")"
publisher_address="$(jq -r --arg profile "$PROFILE" '.Result[$profile].account // empty' <<<"$profile_json")"
has_private_key="$(jq -r --arg profile "$PROFILE" '.Result[$profile].has_private_key // false' <<<"$profile_json")"
if [[ -z "$publisher_address" || "$has_private_key" != "true" ]]; then
  echo "Profile $PROFILE must contain an account and private key." >&2
  exit 1
fi
publisher_address="0x${publisher_address#0x}"

env_tmp="$ENV_FILE.tmp"
{
  printf 'export APTOS_BIN=%q\n' "$APTOS_BIN"
  printf 'export APTOS_DEVNET_PROFILE=%q\n' "$PROFILE"
  printf 'export APTOS_DEVNET_PROFILE_DIR=%q\n' "$PROFILE_DIR"
  printf 'export APTOS_DEVNET_REST_URL=%q\n' "$REST_URL"
  printf 'export APTOS_DEVNET_FAUCET_URL=%q\n' "$FAUCET_URL"
  printf 'export APTOS_DEVNET_CHAIN_ID=%q\n' "$DEVNET_CHAIN_ID"
  printf 'export APTOS_DEVNET_PUBLISHER_ADDRESS=%q\n' "$publisher_address"
} >"$env_tmp"
mv "$env_tmp" "$ENV_FILE"
chmod 600 "$ENV_FILE"

echo "Devnet publisher address: $publisher_address"
balance_before="$(account_balance "$publisher_address")"
if ! [[ "$balance_before" =~ ^[0-9]+$ ]]; then
  echo "Unable to read Devnet APT balance for $publisher_address." >&2
  exit 1
fi
echo "Current balance: $balance_before octas"

if [[ "$FUND_ACCOUNT" == "1" && "$balance_before" -lt "$FUND_AMOUNT" ]]; then
  echo "Requesting $FUND_AMOUNT octas from the Devnet Faucet..."
  if ! (
    cd "$PROFILE_DIR"
    "$APTOS_BIN" account fund-with-faucet \
      --profile "$PROFILE" \
      --account "$publisher_address" \
      --amount "$FUND_AMOUNT" \
      --faucet-url "$FAUCET_URL" \
      --url "$REST_URL"
  ); then
    echo "Devnet Faucet request failed. The profile and public address remain available." >&2
    echo "Fund $publisher_address manually, then rerun with --no-fund." >&2
    exit 1
  fi
elif [[ "$FUND_ACCOUNT" == "1" ]]; then
  echo "Faucet skipped: balance already meets the requested minimum."
else
  echo "Faucet skipped by --no-fund."
fi

balance_after="$(account_balance "$publisher_address")"
if ! [[ "$balance_after" =~ ^[0-9]+$ ]]; then
  echo "Unable to read final Devnet APT balance for $publisher_address." >&2
  exit 1
fi
if [[ "$FUND_ACCOUNT" == "1" && "$balance_after" == "0" ]]; then
  echo "The publisher still has no Devnet APT for gas." >&2
  exit 1
fi

echo "Devnet profile initialization is ready."
echo "  Profile: $PROFILE"
echo "  Profile directory: $PROFILE_DIR"
echo "  Address: $publisher_address"
echo "  Balance: $balance_after octas (100000000 octas = 1 APT)"
echo "  Environment file: $ENV_FILE"
printf '  Next: source %q && ./scripts/devnet-deploy.sh --no-fund\n' "$ENV_FILE"
