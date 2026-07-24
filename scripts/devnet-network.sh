#!/usr/bin/env bash

OFFICIAL_DEVNET_REST_URL="https://api.devnet.aptoslabs.com/v1"
DEVNET_CHAIN_ID=""

resolve_devnet_chain_id() {
  local rest_url="${1%/}"
  local observed_chain_id="$2"
  local expected_chain_id="${APTOS_DEVNET_CHAIN_ID:-}"

  if ! [[ "$observed_chain_id" =~ ^[1-9][0-9]*$ ]] || ((observed_chain_id > 255)); then
    echo "Devnet endpoint returned an invalid chain ID: ${observed_chain_id:-unknown}." >&2
    return 1
  fi

  if [[ -z "$expected_chain_id" && "$rest_url" == "$OFFICIAL_DEVNET_REST_URL" ]]; then
    expected_chain_id="$observed_chain_id"
  elif [[ -z "$expected_chain_id" ]]; then
    local official_ledger
    official_ledger="$(curl -fsS --max-time 15 "$OFFICIAL_DEVNET_REST_URL")" || {
      echo "Unable to confirm the current official Aptos Devnet chain ID." >&2
      return 1
    }
    expected_chain_id="$(jq -r '.chain_id // empty' <<<"$official_ledger")"
  fi

  if ! [[ "$expected_chain_id" =~ ^[1-9][0-9]*$ ]] || ((expected_chain_id > 255)); then
    echo "APTOS_DEVNET_CHAIN_ID must be an integer between 1 and 255." >&2
    return 1
  fi
  if [[ "$observed_chain_id" != "$expected_chain_id" ]]; then
    echo "Refusing Devnet operation: expected chain ID $expected_chain_id, received $observed_chain_id." >&2
    return 1
  fi

  DEVNET_CHAIN_ID="$observed_chain_id"
}

