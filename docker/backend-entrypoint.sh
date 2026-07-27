#!/bin/sh

set -eu

RUNTIME_DIR=/tmp/aptos-clob-swap-runtime

copy_runtime_file() {
  source_path="$1"
  target_name="$2"

  if [ ! -f "$source_path" ]; then
    echo "Required runtime file not found: $source_path" >&2
    exit 1
  fi

  target_path="$RUNTIME_DIR/$target_name"
  cp "$source_path" "$target_path"
  chown node:node "$target_path"
  chmod 0400 "$target_path"
  printf '%s\n' "$target_path"
}

prepare_projection_database() {
  database_path="${PROJECTION_SQLITE_PATH:-${MEME_SQLITE_PATH:-}}"
  if [ -z "$database_path" ]; then
    return
  fi
  database_dir="$(dirname "$database_path")"
  legacy_path="$database_dir/meme-projection.sqlite"
  mkdir -p "$database_dir"
  if [ "$database_path" != "$legacy_path" ] \
    && [ ! -e "$database_path" ] \
    && [ -e "$legacy_path" ]; then
    for suffix in "" "-wal" "-shm"; do
      if [ -e "$legacy_path$suffix" ]; then
        mv "$legacy_path$suffix" "$database_path$suffix"
      fi
    done
  fi
  chown node:node "$database_dir"
  for suffix in "" "-wal" "-shm"; do
    if [ -e "$database_path$suffix" ]; then
      chown node:node "$database_path$suffix"
    fi
  done
}

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$RUNTIME_DIR"
  chown node:node "$RUNTIME_DIR"
  chmod 0700 "$RUNTIME_DIR"

  if [ -n "${NODE_API_KEY_FILE:-}" ]; then
    NODE_API_KEY_FILE="$(copy_runtime_file "$NODE_API_KEY_FILE" node-api-key)"
    export NODE_API_KEY_FILE
  fi

  if [ -n "${DEPLOYMENT_CONFIG:-}" ]; then
    DEPLOYMENT_CONFIG="$(copy_runtime_file "$DEPLOYMENT_CONFIG" deployment.json)"
    export DEPLOYMENT_CONFIG
  fi

  if [ -n "${BOT_ENV_FILE:-}" ]; then
    BOT_ENV_FILE="$(copy_runtime_file "$BOT_ENV_FILE" bot.env)"
    export BOT_ENV_FILE
  fi

  prepare_projection_database
  exec su node -s /bin/sh -c 'exec "$@"' _ "$@"
fi

exec "$@"
