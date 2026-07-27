#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=devnet-docker-common.sh
source "$SCRIPT_DIR/devnet-docker-common.sh"

REMOVE_VOLUMES=0

usage() {
  cat <<'EOF'
Stop the Devnet Docker frontend, backend, and optional Bot.

Usage:
  scripts/devnet-docker-stop.sh [options]

Options:
  --env-file <path>  Docker settings file (default: .env.devnet)
  --volumes          Also remove Bot and CLOB/Meme projection state volumes
  -h, --help         Show this help
EOF
}

while (($# > 0)); do
  case "$1" in
    --env-file) DOCKER_ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --volumes) REMOVE_VOLUMES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

require_command docker
docker compose version >/dev/null

args=(--profile bot down --remove-orphans)
if [[ "$REMOVE_VOLUMES" == "1" ]]; then
  args+=(--volumes)
fi
compose "${args[@]}"
