#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$PROJECT_DIR/compose.devnet.yaml"
DOCKER_ENV_FILE="${APTOS_DEVNET_DOCKER_ENV_FILE:-$PROJECT_DIR/.env.devnet}"

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

load_docker_environment() {
  if [[ "$DOCKER_ENV_FILE" != /* ]]; then
    DOCKER_ENV_FILE="$PROJECT_DIR/${DOCKER_ENV_FILE#./}"
  fi
  if [[ -f "$DOCKER_ENV_FILE" ]]; then
    set -a
    # This file contains Docker Compose settings only; private keys belong in bot.env.
    source "$DOCKER_ENV_FILE"
    set +a
  fi
}

project_path() {
  if [[ "$1" == /* ]]; then
    printf '%s\n' "$1"
  else
    printf '%s/%s\n' "$PROJECT_DIR" "${1#./}"
  fi
}

prepare_docker_inputs() {
  local deployment_override="${DEVNET_DEPLOYMENT_FILE-}"
  local node_key_override="${DEVNET_NODE_API_KEY_FILE-}"
  local bot_env_override="${DEVNET_BOT_ENV_FILE-}"
  local port_override="${APP_PORT-}"
  local bind_override="${APP_BIND_ADDRESS-}"
  local has_deployment_override="${DEVNET_DEPLOYMENT_FILE+x}"
  local has_node_key_override="${DEVNET_NODE_API_KEY_FILE+x}"
  local has_bot_env_override="${DEVNET_BOT_ENV_FILE+x}"
  local has_port_override="${APP_PORT+x}"
  local has_bind_override="${APP_BIND_ADDRESS+x}"

  load_docker_environment
  [[ -z "$has_deployment_override" ]] || DEVNET_DEPLOYMENT_FILE="$deployment_override"
  [[ -z "$has_node_key_override" ]] || DEVNET_NODE_API_KEY_FILE="$node_key_override"
  [[ -z "$has_bot_env_override" ]] || DEVNET_BOT_ENV_FILE="$bot_env_override"
  [[ -z "$has_port_override" ]] || APP_PORT="$port_override"
  [[ -z "$has_bind_override" ]] || APP_BIND_ADDRESS="$bind_override"

  DEVNET_DEPLOYMENT_FILE="$(project_path "${DEVNET_DEPLOYMENT_FILE:-.devnet/deployment.json}")"
  DEVNET_NODE_API_KEY_FILE="$(project_path "${DEVNET_NODE_API_KEY_FILE:-.devnet/node-api-key}")"
  DEVNET_BOT_ENV_FILE="$(project_path "${DEVNET_BOT_ENV_FILE:-.devnet/bot.env}")"
  APP_PORT="${APP_PORT:-3300}"
  APP_BIND_ADDRESS="${APP_BIND_ADDRESS:-127.0.0.1}"

  if ! [[ "$APP_PORT" =~ ^[1-9][0-9]*$ ]] || ((APP_PORT > 65535)); then
    echo "APP_PORT must be an integer between 1 and 65535." >&2
    exit 2
  fi
  if [[ ! -f "$DEVNET_DEPLOYMENT_FILE" ]]; then
    echo "Devnet deployment file not found: $DEVNET_DEPLOYMENT_FILE" >&2
    echo "Publish first with ./scripts/devnet-redeploy.sh --no-start." >&2
    exit 1
  fi
  if ! jq -e '
    .configured == true and
    .network == "devnet" and
    (.moduleAddress | type == "string" and length > 2) and
    (.restUrl | type == "string" and length > 0) and
    (.chainId | type == "number")
  ' "$DEVNET_DEPLOYMENT_FILE" >/dev/null; then
    echo "Invalid Devnet deployment configuration: $DEVNET_DEPLOYMENT_FILE" >&2
    exit 1
  fi

  mkdir -p "$(dirname "$DEVNET_NODE_API_KEY_FILE")"
  if [[ -n "${NODE_API_KEY:-${APTOS_API_KEY:-}}" ]]; then
    printf '%s\n' "${NODE_API_KEY:-$APTOS_API_KEY}" >"$DEVNET_NODE_API_KEY_FILE"
  elif [[ ! -f "$DEVNET_NODE_API_KEY_FILE" ]]; then
    : >"$DEVNET_NODE_API_KEY_FILE"
  fi
  chmod 600 "$DEVNET_NODE_API_KEY_FILE"

  export APP_BIND_ADDRESS APP_PORT
  export DEVNET_DEPLOYMENT_FILE DEVNET_NODE_API_KEY_FILE DEVNET_BOT_ENV_FILE
}

compose() {
  if [[ "$DOCKER_ENV_FILE" != /* ]]; then
    DOCKER_ENV_FILE="$PROJECT_DIR/${DOCKER_ENV_FILE#./}"
  fi
  local command=(docker compose --project-directory "$PROJECT_DIR" -f "$COMPOSE_FILE")
  if [[ -f "$DOCKER_ENV_FILE" ]]; then
    command+=(--env-file "$DOCKER_ENV_FILE")
  fi
  "${command[@]}" "$@"
}
