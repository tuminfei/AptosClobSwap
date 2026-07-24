#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=devnet-docker-common.sh
source "$SCRIPT_DIR/devnet-docker-common.sh"

BUILD_IMAGES=1
START_BOT=0

usage() {
  cat <<'EOF'
Start the Devnet frontend and backend with Docker Compose.

Usage:
  scripts/devnet-docker-start.sh [options]

Options:
  --env-file <path>       Docker settings file (default: .env.devnet)
  --deployment <path>     Existing Devnet deployment JSON
  --node-api-key <path>   Aptos node API key file
  --port <port>           Host frontend port (default: 3300)
  --bind <address>        Host bind address (default: 127.0.0.1)
  --with-bot              Start the optional Devnet Bot profile
  --bot-env <path>        Bot environment file (default: .devnet/bot.env)
  --no-build              Reuse existing Docker images
  -h, --help              Show this help

NODE_API_KEY or APTOS_API_KEY is copied into the mode-0600 node API key file
when supplied. The deployment profile and publisher private key stay on host.
EOF
}

while (($# > 0)); do
  case "$1" in
    --env-file) DOCKER_ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --deployment) DEVNET_DEPLOYMENT_FILE="${2:?Missing value for --deployment}"; shift 2 ;;
    --node-api-key) DEVNET_NODE_API_KEY_FILE="${2:?Missing value for --node-api-key}"; shift 2 ;;
    --port) APP_PORT="${2:?Missing value for --port}"; shift 2 ;;
    --bind) APP_BIND_ADDRESS="${2:?Missing value for --bind}"; shift 2 ;;
    --with-bot) START_BOT=1; shift ;;
    --bot-env) DEVNET_BOT_ENV_FILE="${2:?Missing value for --bot-env}"; shift 2 ;;
    --no-build) BUILD_IMAGES=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

require_command docker
require_command curl
require_command jq
docker compose version >/dev/null
prepare_docker_inputs

services=(frontend)
compose_args=(up -d)
if [[ "$BUILD_IMAGES" == "1" ]]; then
  compose_args+=(--build)
else
  compose_args+=(--no-build --pull never)
fi
if [[ "$START_BOT" == "1" ]]; then
  if [[ ! -f "$DEVNET_BOT_ENV_FILE" ]]; then
    echo "Bot environment file not found: $DEVNET_BOT_ENV_FILE" >&2
    echo "Copy offchain/bot.env.example, configure disposable Devnet accounts, and retry." >&2
    exit 1
  fi
  chmod 600 "$DEVNET_BOT_ENV_FILE"
  services+=(bot)
  if ! compose --profile bot "${compose_args[@]}" "${services[@]}"; then
    echo "Docker Compose failed while starting the Devnet application." >&2
    compose --profile bot ps >&2 || true
    compose --profile bot logs --tail=150 backend frontend bot >&2 || true
    exit 1
  fi
else
  if ! compose "${compose_args[@]}" "${services[@]}"; then
    echo "Docker Compose failed while starting the Devnet application." >&2
    compose ps >&2 || true
    compose logs --tail=150 backend frontend >&2 || true
    exit 1
  fi
fi

verification_host="$APP_BIND_ADDRESS"
if [[ "$verification_host" == "0.0.0.0" || "$verification_host" == "::" ]]; then
  verification_host="127.0.0.1"
fi
base_url="http://$verification_host:$APP_PORT"
echo "Waiting for $base_url/health ..."
ready=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "$base_url/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  echo "Docker services did not become healthy in time." >&2
  compose ps >&2
  compose logs --tail=100 backend frontend >&2
  exit 1
fi

"$SCRIPT_DIR/devnet-docker-verify.sh" \
  --deployment "$DEVNET_DEPLOYMENT_FILE" \
  --base-url "$base_url"

echo "Devnet Docker application is ready."
echo "  Frontend: $base_url"
echo "  API: $base_url/v1/config"
if [[ "$START_BOT" == "1" ]]; then
  echo "  Bot: enabled (docker compose profile: bot)"
fi
