#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=devnet-docker-common.sh
source "$SCRIPT_DIR/devnet-docker-common.sh"

RESTART_BACKEND=0
CONFIRMATION=""
BASE_URL=""
MAX_LEDGER_LAG="100000"
EVIDENCE_FILE=""
EXPECT_CONTAINED=0

usage() {
  cat <<'EOF'
Verify or restart the Docker backend's durable CLOB and Meme projections.

Usage:
  scripts/meme-v2-rebuild-index.sh [options]

Options:
  --env-file <path>       Docker settings file (default: .env.devnet)
  --deployment <path>     Devnet deployment JSON
  --app-url <url>         Application origin (default from bind/port)
  --max-ledger-lag <u64>  Maximum accepted projection lag (default: 100000)
  --expect-contained      Require creation and Adapter authorization to be false
  --restart-backend       Restart only the backend container before reconciliation
  --confirm <value>       Required value: restart-backend
  --evidence <path>       Output JSON (default: .devnet/meme-v2-index-rebuild.json)
  -h, --help              Show this help

The script never reads a publisher private key and never submits a transaction.
EOF
}

while (($# > 0)); do
  case "$1" in
    --env-file) DOCKER_ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --deployment) DEVNET_DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --app-url) BASE_URL="${2:?Missing value for --app-url}"; shift 2 ;;
    --max-ledger-lag) MAX_LEDGER_LAG="${2:?Missing value for --max-ledger-lag}"; shift 2 ;;
    --expect-contained) EXPECT_CONTAINED=1; shift ;;
    --restart-backend) RESTART_BACKEND=1; shift ;;
    --confirm) CONFIRMATION="${2:?Missing value for --confirm}"; shift 2 ;;
    --evidence) EVIDENCE_FILE="${2:?Missing value for --evidence}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if ! [[ "$MAX_LEDGER_LAG" =~ ^(0|[1-9][0-9]*)$ ]]; then
  echo "--max-ledger-lag must be a decimal integer." >&2
  exit 2
fi
if [[ "$RESTART_BACKEND" == "1" && "$CONFIRMATION" != "restart-backend" ]]; then
  echo "--restart-backend requires --confirm restart-backend." >&2
  exit 2
fi

require_command node
require_command jq
require_command curl
if [[ "$RESTART_BACKEND" == "1" ]]; then
  require_command docker
  docker compose version >/dev/null
fi
prepare_docker_inputs

if [[ -z "$BASE_URL" ]]; then
  verification_host="$APP_BIND_ADDRESS"
  if [[ "$verification_host" == "0.0.0.0" || "$verification_host" == "::" ]]; then
    verification_host="127.0.0.1"
  fi
  BASE_URL="http://$verification_host:$APP_PORT"
fi
BASE_URL="${BASE_URL%/}"
EVIDENCE_FILE="${EVIDENCE_FILE:-$PROJECT_DIR/.devnet/meme-v2-index-rebuild.json}"

check_command=(
  node "$PROJECT_DIR/offchain/scripts/check-meme-v2-recovery.js"
  --deployment "$DEVNET_DEPLOYMENT_FILE"
  --app-url "$BASE_URL"
  --max-ledger-lag "$MAX_LEDGER_LAG"
  --api-key-file "$DEVNET_NODE_API_KEY_FILE"
  --json
)
if [[ "$EXPECT_CONTAINED" == "1" ]]; then
  check_command+=(--expect-creation false --expect-adapter false)
fi

set +e
BEFORE="$("${check_command[@]}")"
before_status=$?
set -e
if ((before_status == 2)); then
  echo "$BEFORE" >&2
  exit 2
fi
if [[ "$RESTART_BACKEND" != "1" ]]; then
  printf '%s\n' "$BEFORE" | jq .
  exit "$before_status"
fi

echo "Restarting only the Devnet backend container..."
compose restart backend
ready=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "$BASE_URL/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  echo "Backend did not become healthy after restart." >&2
  compose logs --tail=120 backend >&2 || true
  exit 1
fi

AFTER="$("${check_command[@]}")"
RESULT="$(jq -nc \
  --argjson before "$BEFORE" \
  --argjson after "$AFTER" \
  '{
    schemaVersion: 1,
    generatedAt: (now | todateiso8601),
    operation: "docker-backend-projection-rebuild",
    before: $before,
    after: $after,
    passed: $after.compatible
  }')"
mkdir -p "$(dirname "$EVIDENCE_FILE")"
printf '%s\n' "$RESULT" | jq . >"$EVIDENCE_FILE"
echo "Projection rebuild passed."
echo "Evidence: $EVIDENCE_FILE"
