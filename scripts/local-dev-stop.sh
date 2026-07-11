#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

stopped=false
if stop_pid_file "$LOCALNET_DIR/bot.pid" "local trading Bot"; then
  stopped=true
fi
if stop_pid_file "$LOCALNET_DIR/app.pid" "local application"; then
  stopped=true
fi
if stop_pid_file "$LOCALNET_DIR/localnet.pid" "Aptos Localnet"; then
  stopped=true
fi
if [[ "$stopped" == "false" ]]; then
  echo "No script-managed local processes were found."
else
  echo "Local development environment stopped."
fi
