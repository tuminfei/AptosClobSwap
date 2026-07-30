# Devnet Contract And Docker Deployment

This runbook publishes the Move package to Aptos Devnet and runs the frontend,
read API, and optional trading Bot with Docker Compose.

## Deployment model

```mermaid
flowchart LR
    CLI["Host: Aptos CLI"] -->|"publish package"| DEVNET["Aptos Devnet"]
    WALLET["Browser wallet"] -->|"sign and submit trades"| DEVNET
    BOT["Docker: optional Bot"] -->|"sign and submit test trades"| DEVNET
    API["Docker: backend"] -->|"views and event reads"| DEVNET
    WEB["Docker: Nginx frontend"] -->|"/v1 proxy"| API
    USER["Browser"] --> WEB
    CONFIG[".devnet/deployment.json"] -->|"read-only mount"| API
```

The publisher profile and private key remain in `.devnet/deployer` on the
host. Docker receives only the public deployment JSON. Contract publication is
kept outside the image so rebuilding or distributing an application image
cannot publish or upgrade a package.

The runtime contains:

| Service | Responsibility | Exposure |
| --- | --- | --- |
| `frontend` | Nginx static frontend and same-origin `/v1` proxy | `0.0.0.0:3300` by default |
| `backend` | Node.js market discovery, projection, quote, dashboard, and wallet-balance API | Compose network only |
| `bot` | Optional CLOB liquidity and Meme launch/test workers | Compose `bot` profile only |

The backend persists the CLOB and Meme projections with independent ledger
checkpoints in the `projection_state` SQLite volume. Container rebuilds retain
it; see `sqlite-projections.md` for backup and network-reset recovery.

## Prerequisites

- Docker Engine with the `docker compose` plugin.
- `curl`, `jq`, Node.js, npm, and the Aptos CLI build dependencies.
- Devnet access to the REST endpoint and Faucet.
- An optional Aptos node API key for higher read limits.
- Disposable, separately funded maker and taker keys when live Bot mode is
  enabled.

Run all commands from `aptos-move/aptos-clob-swap`.

## Configuration

Create the non-secret Docker settings file:

```bash
cp .env.devnet.example .env.devnet
```

The default binds the frontend to `0.0.0.0:3300`, so it is reachable through
the host's network interfaces. Restrict the host firewall and place it behind
an external TLS reverse proxy before sharing it; set
`APP_BIND_ADDRESS=127.0.0.1` for host-only access.

Pass an Aptos provider key without storing it in Compose:

```bash
export NODE_API_KEY="<provider API key>"
```

The start script writes this value to `.devnet/node-api-key` with mode `0600`.
Compose mounts it as `/run/secrets/node_api_key`; it is not copied into either
image or returned by `/v1/config`. An empty secret file is used when no key is
configured.

## One-command deployment

By default, the complete workflow first requires independent-audit admission,
then checks the required 0x5/0x7 ABIs, initializes or reuses an isolated Devnet
account, funds gas, runs Move tests, publishes the combined package, initializes
Meme V2 with creation closed, builds both images, starts Compose, and runs
HTTP/on-chain verification:

```bash
./scripts/devnet-release.sh --start-docker
```

Useful options:

```bash
./scripts/devnet-release.sh --start-docker --no-fund
./scripts/devnet-release.sh --start-docker --port 8080
./scripts/devnet-release.sh --start-docker --bind 0.0.0.0
./scripts/devnet-release.sh --skip-audit --start-docker --bind 0.0.0.0 --port 3300
```

`--skip-audit` is only for an explicitly unaudited Devnet test deployment. It
does not skip ABI checks, Move tests, initialization, or deployment
verification, and the resulting public deployment metadata is marked
`auditSkipped: true`.

On success:

- Local frontend check: `http://127.0.0.1:3300`
- Health: `http://127.0.0.1:3300/health`
- Public deployment metadata: `http://127.0.0.1:3300/v1/config`
- Market discovery: `http://127.0.0.1:3300/v1/markets`

A new package has no market. Create a Devnet token/APT test market with the
host-side publisher profile:

```bash
./scripts/create-test-market.sh \
  --deployment .devnet/deployment.json \
  --profile-dir .devnet/deployer \
  --name "Devnet Market Token" \
  --symbol DMT \
  --decimals 6 \
  --supply 1000000 \
  --price-step 0.0001 \
  --size-step 0.01
```

The backend discovers the new market without an image rebuild. A connected
Devnet wallet can then deposit assets into the Vault and submit swaps or maker
orders from the frontend.

## Separate publication and runtime

For CI/CD or controlled operations, keep the two stages separate:

```bash
./scripts/devnet-release.sh
./scripts/devnet-docker-start.sh
```

The first command performs contract transactions and writes
`.devnet/deployment.json`. The second command validates that file, builds the
images, and starts the frontend/backend containers. Restart an existing image
without rebuilding:

```bash
./scripts/devnet-docker-start.sh --no-build
```

Run the acceptance checks independently:

```bash
./scripts/devnet-docker-verify.sh
```

Verification checks:

1. The proxied `/health` endpoint is ready.
2. `/v1/config` matches the mounted module address and chain ID.
3. The current REST endpoint still reports the deployment chain ID.
4. `swap_router` is present at the published account.
5. `meme_launchpad` is present, creation is closed, and Controller Adapter
   authorization is restored.
6. Dynamic market discovery returns a valid list, including an empty list
   before the first market is created.

## Optional Devnet Bot

The Bot is deliberately excluded from the default Compose startup. Prepare its
ignored mode-`0600` environment file:

```bash
cp offchain/bot.env.example .devnet/bot.env
chmod 600 .devnet/bot.env
```

For live Devnet operation, set at least:

```dotenv
BOT_MODE=live
BOT_NETWORK=devnet
BOT_CONFIRM_LIVE=DEVNET_ONLY
BOT_CHAIN_ID=<value from .devnet/deployment.json>
BOT_MODULE_ADDRESS=0x...
BOT_MARKET_ID=0
BOT_CLOB_ENABLED=true
BOT_MEME_ENABLED=false
BOT_MAKER_PRIVATE_KEY=0x...
BOT_TAKER_PRIVATE_KEY=0x...
BOT_MAX_CYCLES=0
```

Also set the selected market's atomic price/size parameters. Both disposable
accounts must hold gas and must deposit the correct assets into `swap_vault`.
The CLOB and Meme workers share a per-account submission queue, so one
container may safely run both without reusing an Aptos sequence number.

Devnet release keeps Meme creation closed. Enabling the Meme worker requires a
separate governance decision to enable the intended template and creation
switch. Then set `BOT_MEME_ENABLED=true`, a positive
`BOT_MEME_MAX_LAUNCHES`, bounded buy/sell values, and enough disposable-account
APT. The Bot does not open creation or alter any governance switch.
Get the active chain ID with
`jq -r '.chainId' .devnet/deployment.json`; do not reuse an ID copied before a
Devnet reset.
Start all three services:

```bash
./scripts/devnet-docker-start.sh --with-bot
```

Compose mounts `.devnet/bot.env` read-only and starts Node with
`--env-file=/run/secrets/bot.env`. Private keys are not Docker build arguments,
image layers, or Compose environment entries. They are still readable inside
the Bot container, so use Devnet-only accounts and restrict host access.

## Operations

Inspect status and logs:

```bash
docker compose -f compose.devnet.yaml ps
docker compose -f compose.devnet.yaml logs -f frontend backend
docker compose -f compose.devnet.yaml --profile bot logs -f bot
```

Create a verified online projection backup without stopping the backend:

```bash
backup_name="projections-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
docker compose -f compose.devnet.yaml exec backend \
  npm run backup:projections -- \
  --output "/app/offchain/state/backups/$backup_name"
mkdir -p .devnet/backups
docker compose -f compose.devnet.yaml cp \
  "backend:/app/offchain/state/backups/$backup_name" \
  ".devnet/backups/$backup_name"
```

The guarded restore procedure and rollback archive behavior are documented in
`docs/sqlite-projections.md`.

When the inspection report shows substantial reclaimable bytes, use the
offline, backup-first compaction procedure in `docs/sqlite-projections.md`.
SQLite reuses free pages automatically, so compaction is not a routine restart
step.

Stop the application while retaining the Bot and projection state volumes:

```bash
./scripts/devnet-docker-stop.sh
```

Stop and remove Bot and projection state:

```bash
./scripts/devnet-docker-stop.sh --volumes
```

Rebuilding containers never republishes the contract. Republish only with
`devnet-release.sh`; a new publication updates the mounted deployment JSON and
must be followed by an application restart.

## Transaction boundaries

- The Aptos CLI publisher signs package publication from the host-only profile.
- Extension Wallet and Web Wallet transactions go from the browser directly
  to the Devnet REST endpoint in `/v1/config`; backend and Nginx never receive
  wallet private keys.
- The backend is read-only with respect to chain state. Its local Faucet route
  rejects non-Localnet deployments.
- The optional Bot signs only inside its own container using the mounted
  Devnet-only key file.

## Production follow-up

This Compose stack is a Devnet test deployment, not a production DEX stack.
Before a public or Mainnet deployment, add a persistent indexer/database,
TLS and domain routing, authenticated administration, centralized logs and
metrics, container image signing/scanning, secret-manager integration,
backups, alerting, rate limits, and independent Move/security review. Pin
images by digest in release infrastructure and run the same ABI compatibility
gate immediately before every publication.
