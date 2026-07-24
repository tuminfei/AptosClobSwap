#!/usr/bin/env bash

set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/local-common.sh"

require_command npm

if ! (cd "$PROJECT_DIR/frontend" && npm ls --depth=0 --silent >/dev/null 2>&1); then
  echo "Installing frontend dependencies from package-lock.json..."
  (cd "$PROJECT_DIR/frontend" && npm ci --prefer-offline --no-audit --no-fund)
fi

echo "Running Web Wallet page interaction tests..."
npm --prefix "$PROJECT_DIR/frontend" run test:pages
npm --prefix "$PROJECT_DIR/frontend" run check
npm --prefix "$PROJECT_DIR/frontend" run build

echo "Frontend page tests, type checking, and production build passed."
