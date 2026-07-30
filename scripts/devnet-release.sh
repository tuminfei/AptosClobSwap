#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

DEVNET_DIR="${APTOS_DEVNET_DIR:-$PROJECT_DIR/.devnet}"
ENV_FILE="${APTOS_DEVNET_ENV_FILE:-$DEVNET_DIR/profile.env}"
DEPLOYMENT_FILE="${APTOS_DEVNET_DEPLOYMENT_FILE:-$DEVNET_DIR/deployment.json}"
MEME_DEPLOYMENT_FILE="${APTOS_DEVNET_MEME_DEPLOYMENT_FILE:-$DEVNET_DIR/meme-v2-deployment.json}"
CANARY_CONFIG_FILE="${APTOS_DEVNET_CANARY_CONFIG:-$PROJECT_DIR/config/meme-v2.devnet-canary.json}"
AUDIT_MANIFEST_FILE="${APTOS_DEVNET_AUDIT_MANIFEST:-$PROJECT_DIR/.audit/meme-v2-security-manifest.json}"
AUDIT_ATTESTATION_FILE="${APTOS_DEVNET_AUDIT_ATTESTATION:-$PROJECT_DIR/.release/meme-v2-audit-attestation.json}"
AUDIT_FINDINGS_FILE="${APTOS_DEVNET_AUDIT_FINDINGS:-$PROJECT_DIR/.release/meme-v2-audit-findings.json}"
AUDIT_HANDOFF_ROOT="${APTOS_DEVNET_AUDIT_HANDOFF_ROOT:-$PROJECT_DIR/.audit/handoff}"

FUND_ACCOUNT=1
PREFLIGHT_ONLY=0
SKIP_AUDIT=0
START_MODE="none"
INSTALL_MODE=""
PORT_VALUE=""
DOCKER_ARGS=()
DOCKER_ARG_COUNT=0

usage() {
  cat <<'EOF'
Safely publish, initialize, and verify Aptos CLOB Swap + Meme V2 on Devnet.

Usage:
  scripts/devnet-release.sh [options]

Options:
  --preflight-only          Run offline audit admission and Devnet ABI checks
  --skip-audit              DANGER: publish an explicitly unaudited Devnet build
  --no-fund                 Do not request Faucet APT for the publisher
  --start-host              Start the API/frontend on the host after publication
  --start-docker            Start frontend/backend with Docker Compose
  --install                 Reinstall npm dependencies for --start-host
  --skip-install            Reject missing dependencies for --start-host
  --with-bot                Start the optional Docker Devnet Bot profile
  --bot-env <path>          Docker Bot environment file
  --env-file <path>         Docker Compose settings file
  --node-api-key <path>     Docker node API key file
  --port <port>             Host application port
  --bind <address>          Docker host bind address
  --no-build                Reuse existing Docker images
  --canary-config <path>    Restricted Meme V2 Devnet configuration
  --audit-manifest <path>   Clean Move audit manifest
  --audit-attestation <p>  Independent auditor attestation
  --audit-findings <path>   Final itemized audit findings register
  --audit-handoff-root <p> Root containing frozen audit handoffs
  -h, --help                Show this help

Write modes fail closed unless independent audit admission passes or
--skip-audit is explicitly supplied. Skipping audit does not skip ABI checks,
Move tests, initialization checks, or post-deployment verification. Publication
and Meme initialization reuse one publisher profile and one Move package
address. Global Meme creation remains closed after this command.
EOF
}

while (($# > 0)); do
  case "$1" in
    --preflight-only) PREFLIGHT_ONLY=1; shift ;;
    --skip-audit) SKIP_AUDIT=1; shift ;;
    --no-fund) FUND_ACCOUNT=0; shift ;;
    --start-host)
      if [[ "$START_MODE" == "docker" ]]; then
        echo "--start-host and --start-docker are mutually exclusive." >&2
        exit 2
      fi
      START_MODE="host"
      shift
      ;;
    --start-docker)
      if [[ "$START_MODE" == "host" ]]; then
        echo "--start-host and --start-docker are mutually exclusive." >&2
        exit 2
      fi
      START_MODE="docker"
      shift
      ;;
    --install) INSTALL_MODE="install"; shift ;;
    --skip-install) INSTALL_MODE="skip-install"; shift ;;
    --with-bot) DOCKER_ARGS+=(--with-bot); DOCKER_ARG_COUNT=$((DOCKER_ARG_COUNT + 1)); shift ;;
    --port) PORT_VALUE="${2:?Missing value for --port}"; shift 2 ;;
    --bot-env|--env-file|--node-api-key|--bind)
      DOCKER_ARGS+=("$1" "${2:?Missing value for $1}")
      DOCKER_ARG_COUNT=$((DOCKER_ARG_COUNT + 2))
      shift 2
      ;;
    --no-build) DOCKER_ARGS+=(--no-build); DOCKER_ARG_COUNT=$((DOCKER_ARG_COUNT + 1)); shift ;;
    --canary-config) CANARY_CONFIG_FILE="${2:?Missing value for --canary-config}"; shift 2 ;;
    --audit-manifest) AUDIT_MANIFEST_FILE="${2:?Missing value for --audit-manifest}"; shift 2 ;;
    --audit-attestation) AUDIT_ATTESTATION_FILE="${2:?Missing value for --audit-attestation}"; shift 2 ;;
    --audit-findings) AUDIT_FINDINGS_FILE="${2:?Missing value for --audit-findings}"; shift 2 ;;
    --audit-handoff-root) AUDIT_HANDOFF_ROOT="${2:?Missing value for --audit-handoff-root}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ "$START_MODE" != "host" && -n "$INSTALL_MODE" ]]; then
  echo "--install and --skip-install require --start-host." >&2
  exit 2
fi
if [[ "$START_MODE" != "docker" && "$DOCKER_ARG_COUNT" -gt 0 ]]; then
  echo "Docker options require --start-docker." >&2
  exit 2
fi
if [[ "$START_MODE" == "none" && -n "$PORT_VALUE" ]]; then
  echo "--port requires --start-host or --start-docker." >&2
  exit 2
fi
if [[ "$PREFLIGHT_ONLY" == "1" && "$START_MODE" != "none" ]]; then
  echo "--preflight-only cannot start a runtime." >&2
  exit 2
fi

for required_command in node jq; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    echo "Required command not found: $required_command" >&2
    exit 1
  fi
done

if [[ "$SKIP_AUDIT" == "1" ]]; then
  cat >&2 <<'EOF'
WARNING: INDEPENDENT AUDIT ADMISSION IS BEING SKIPPED.
This Devnet deployment must be treated as unaudited and must not be promoted
to Mainnet or represented as audit-approved.
EOF
  echo "Step 1/6: audit admission explicitly skipped for Devnet."
else
  admission_args=(
    --project-dir "$PROJECT_DIR"
    --canary-config "$CANARY_CONFIG_FILE"
    --audit-manifest "$AUDIT_MANIFEST_FILE"
    --audit-attestation "$AUDIT_ATTESTATION_FILE"
    --audit-findings "$AUDIT_FINDINGS_FILE"
    --audit-handoff-root "$AUDIT_HANDOFF_ROOT"
  )

  echo "Step 1/6: checking offline independent-audit admission..."
  node "$PROJECT_DIR/offchain/scripts/check-meme-v2-canary-admission.js" \
    "${admission_args[@]}"
fi

echo "Step 2/6: checking the current Devnet chain and 0x5/0x7 ABIs..."
"$SCRIPT_DIR/devnet-deploy.sh" --check-only

if [[ "$PREFLIGHT_ONLY" == "1" ]]; then
  if [[ "$SKIP_AUDIT" == "1" ]]; then
    echo "Unaudited Devnet preflight passed. Audit admission was skipped; no transaction was submitted."
  else
    echo "Devnet release preflight passed. No profile was read and no transaction was submitted."
  fi
  exit 0
fi

echo "Step 3/6: initializing the isolated Devnet publisher profile..."
init_args=(--env-file "$ENV_FILE")
if [[ "$FUND_ACCOUNT" == "0" ]]; then
  init_args+=(--no-fund)
fi
"$SCRIPT_DIR/devnet-init.sh" "${init_args[@]}"

# profile.env contains public paths and addresses, never the private key.
source "$ENV_FILE"

publish_audit_args=()
if [[ "$SKIP_AUDIT" == "1" ]]; then
  publish_audit_args+=(--skip-audit)
else
  publish_audit_args+=(
    --audit-manifest "$AUDIT_MANIFEST_FILE"
    --audit-attestation "$AUDIT_ATTESTATION_FILE"
    --audit-findings "$AUDIT_FINDINGS_FILE"
    --audit-handoff-root "$AUDIT_HANDOFF_ROOT"
  )
fi

echo "Step 4/6: compiling, testing, and publishing the combined Move package..."
"$SCRIPT_DIR/devnet-deploy.sh" \
  --profile "$APTOS_DEVNET_PROFILE" \
  --profile-dir "$APTOS_DEVNET_PROFILE_DIR" \
  --deployment "$DEPLOYMENT_FILE" \
  --canary-config "$CANARY_CONFIG_FILE" \
  --no-fund \
  "${publish_audit_args[@]}"

echo "Step 5/6: initializing Meme V2 with creation closed..."
"$SCRIPT_DIR/meme-v2-deploy.sh" \
  --network devnet \
  --canary \
  --skip-publish \
  --skip-tests \
  --profile "$APTOS_DEVNET_PROFILE" \
  --profile-dir "$APTOS_DEVNET_PROFILE_DIR" \
  --rest-url "$APTOS_DEVNET_REST_URL" \
  --deployment "$MEME_DEPLOYMENT_FILE" \
  --config "$CANARY_CONFIG_FILE" \
  "${publish_audit_args[@]}"

module_address="$(jq -r '.moduleAddress' "$MEME_DEPLOYMENT_FILE")"
controller_address="$(jq -r '.controllerAddress' "$MEME_DEPLOYMENT_FILE")"
release_mode="devnet-canary"
if [[ "$SKIP_AUDIT" == "1" ]]; then
  release_mode="devnet-unaudited"
fi
deployment_tmp="$DEPLOYMENT_FILE.release.tmp"
jq \
  --arg releaseMode "$release_mode" \
  --argjson auditSkipped "$([[ "$SKIP_AUDIT" == "1" ]] && echo true || echo false)" \
  --slurpfile meme "$MEME_DEPLOYMENT_FILE" '
  . + {
    releaseMode: $releaseMode,
    auditSkipped: $auditSkipped,
    canaryPolicy: $meme[0].canaryPolicy,
    canaryConfigSha256: $meme[0].canaryConfigSha256,
    meme: {
      controllerAddress: $meme[0].controllerAddress,
      templateId: $meme[0].templateId,
      creationEnabled: $meme[0].creationEnabled,
      deploymentLedgerVersion: $meme[0].ledgerVersion
    }
  }
' "$DEPLOYMENT_FILE" >"$deployment_tmp"
mv "$deployment_tmp" "$DEPLOYMENT_FILE"

"$SCRIPT_DIR/meme-v2-deploy.sh" \
  --network devnet \
  --canary \
  --check-only \
  --clob-address "$module_address" \
  --controller-address "$controller_address" \
  --rest-url "$APTOS_DEVNET_REST_URL" \
  --config "$CANARY_CONFIG_FILE"

echo "Step 6/6: release deployment verified."
echo "  Module: $module_address"
echo "  Controller: $controller_address"
echo "  Creation enabled: false"
echo "  Audit skipped: $([[ "$SKIP_AUDIT" == "1" ]] && echo true || echo false)"
echo "  Deployment: $DEPLOYMENT_FILE"

case "$START_MODE" in
  none)
    echo "  Runtime: not started"
    ;;
  host)
    start_args=(--deployment "$DEPLOYMENT_FILE" --env-file "$ENV_FILE")
    if [[ -n "$INSTALL_MODE" ]]; then
      start_args+=("--$INSTALL_MODE")
    fi
    if [[ -n "$PORT_VALUE" ]]; then
      start_args+=(--port "$PORT_VALUE")
    fi
    exec "$SCRIPT_DIR/devnet-start.sh" "${start_args[@]}"
    ;;
  docker)
    if [[ -n "$PORT_VALUE" ]]; then
      DOCKER_ARGS+=(--port "$PORT_VALUE")
      DOCKER_ARG_COUNT=$((DOCKER_ARG_COUNT + 2))
    fi
    if [[ "$DOCKER_ARG_COUNT" == "0" ]]; then
      exec "$SCRIPT_DIR/devnet-docker-start.sh" \
        --deployment "$DEPLOYMENT_FILE"
    fi
    exec "$SCRIPT_DIR/devnet-docker-start.sh" \
      --deployment "$DEPLOYMENT_FILE" \
      "${DOCKER_ARGS[@]}"
    ;;
esac
