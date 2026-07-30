# Devnet Deployment Guide

For the complete Localnet and Devnet script catalog, safety classification, and
command examples, see `docs/scripts.md`.

## Network status

Last checked: 2026-07-24

Aptos CLOB Swap depends on `0x5::aptos_trading` and the `0x7::aptos_experimental` market modules. Devnet currently exposes every required module and public function and is the supported public network for wallet integration. Testnet and Mainnet currently lack the required `0x7` modules.

Always re-run the dependency gate immediately before publication because Devnet framework packages can change.

## Recommended deployment workflow

From `aptos-move/aptos-clob-swap`:

```bash
./scripts/devnet-release.sh --preflight-only
./scripts/devnet-release.sh
```

The preflight first validates the current Move scope against the frozen audit
handoff, approved independent attestation, closed findings register, and
restricted canary config. Only after that offline gate passes does it read the
current Devnet chain ID and verify all imported `0x5` and `0x7` ABIs. It does
not create or read a profile and submits no transaction.

The write command creates or reuses the isolated profile, publishes the
combined Package, initializes Meme V2 with the restricted template, verifies
the complete deployment, and keeps global Meme creation closed.

For Devnet integration testing before the independent report is available, use
the explicit unaudited path:

```bash
./scripts/devnet-release.sh --skip-audit
```

This skips only independent-audit admission. Dependency ABI checks, Move
compile/tests, publisher checks, initialization, creation-closed policy, and
post-deployment verification still run. The deployment JSON is marked
`releaseMode: "devnet-unaudited"` and `auditSkipped: true`; it is not eligible
for Mainnet promotion or audit-approved release claims.

The deployment command then performs these steps:

1. Rechecks independent-audit admission unless explicitly skipped, plus the
   Devnet chain ID and dependency ABIs.
2. Creates an isolated Aptos CLI profile under `.devnet/deployer/` when needed.
3. Requests Devnet APT from the configured Faucet and checks the gas balance.
4. Compiles and runs all Move tests with the publisher named address.
5. Publishes the single CLOB + Meme package.
6. Initializes Adapter, Controller, launch/graduation templates and restores Adapter authorization.
7. Verifies the on-chain template and confirms Meme creation remains closed.
8. Writes the unified `.devnet/deployment.json` for the API and frontend.

`MV2-904` and `MV2-905` remain genuine prerequisites for an audited release.
Until the auditor replaces the placeholder attestation/findings and signs the
frozen source bundle, the default preflight and write publication fail closed.
`--skip-audit` is an explicit Devnet test exception and is recorded in public
deployment metadata.

The generated `.devnet/` directory is ignored by Git because its profile contains a private key. Never expose this directory through the frontend, commit it, or copy it into logs. The initializer applies mode `0700` to the profile directory and mode `0600` to the CLI config and environment file.

## Initialize profile and gas separately

The initializer is idempotent. Running it again reuses the same address and skips Faucet funding when the balance is already at least `100000000` octas (`1 APT`):

```bash
./scripts/devnet-init.sh
```

Generate the profile without requesting APT:

```bash
./scripts/devnet-init.sh --no-fund
```

Request a different minimum balance in octas:

```bash
./scripts/devnet-init.sh --fund-amount 200000000
```

After initialization, load the safe configuration and inspect the public values:

```bash
source .devnet/profile.env
echo "$APTOS_DEVNET_PUBLISHER_ADDRESS"

"$APTOS_BIN" account balance \
  --account "$APTOS_DEVNET_PUBLISHER_ADDRESS" \
  --url "$APTOS_DEVNET_REST_URL"
```

## Profile options

The default profile is `aptos-clob-swap-devnet`. To use an existing profile directory:

```bash
./scripts/devnet-deploy.sh \
  --profile aptos-clob-swap-devnet \
  --profile-dir /secure/path/to/profile \
  --no-fund
```

The profile must contain a private key. The script explicitly passes the
selected REST URL and independently rejects custom endpoints whose chain ID
does not match the current official Devnet.

For a new profile backed by an existing key, use a key file instead of placing a raw private key in shell history:

```bash
./scripts/devnet-deploy.sh \
  --private-key-file /secure/path/devnet-publisher.key
```

If Faucet funding is rate-limited, fund the publisher manually and rerun with
`--no-fund`. `FAUCET_AUTH_TOKEN` and `NODE_API_KEY` are honored by the Aptos
CLI. Custom providers can be selected with `--rest-url`, but they must report
the current official Devnet chain ID and pass the same ABI gate. Set
`APTOS_DEVNET_CHAIN_ID` to pin an expected ID in CI; a Devnet reset then fails
closed until the release configuration is deliberately updated.

## Script configuration

The script accepts these environment overrides:

| Variable | Purpose |
| --- | --- |
| `APTOS_BIN` | Aptos CLI binary |
| `APTOS_DEVNET_REST_URL` | Devnet REST v1 endpoint |
| `APTOS_DEVNET_FAUCET_URL` | Devnet Faucet endpoint |
| `APTOS_DEVNET_PROFILE` | CLI profile name |
| `APTOS_DEVNET_PROFILE_DIR` | Directory containing `.aptos/config.yaml` |
| `APTOS_DEVNET_PRIVATE_KEY_FILE` | Key file used when creating a profile |
| `APTOS_DEVNET_CHAIN_ID` | Optional expected Devnet chain ID pin |
| `APTOS_DEVNET_ENV_FILE` | Safe profile environment output path |
| `APTOS_DEVNET_DEPLOYMENT_FILE` | Deployment JSON output path |
| `APTOS_DEVNET_FUND_AMOUNT` | Faucet amount in octas |
| `APTOS_DEVNET_GAS_PRICE` | Optional publication gas unit price |
| `APTOS_DEVNET_MAX_GAS` | Optional publication maximum gas units |

Run `./scripts/devnet-release.sh --help` for the canonical workflow.
`devnet-init.sh` and `devnet-deploy.sh` remain lower-level operational tools;
write-mode `devnet-deploy.sh` enforces the same audit admission by default.

## Create An Economic Template

After publishing the latest combined package, validate and preview the governed
`economic-model-v1` Template ID `1`:

```bash
./scripts/devnet-create-economic-template.sh
```

The preview submits no transaction and prints the exact `--confirm` value.
Apply only after reviewing the simulation and on-chain target:

```bash
./scripts/devnet-create-economic-template.sh \
  --apply \
  --confirm create-economic-template:1
```

Use `--replace` with `replace-economic-template:1` only for a deliberate update
to an existing ID. The operation never enables global Meme creation. See
`docs/meme-v2-economics.md` for parameters, simulation, guarded ordering, and
evidence.

After reviewing the enabled Economic Template and graduation configuration,
preview the separate global creation admission:

```bash
./scripts/devnet-enable-meme-creation.sh
```

The preview checks the exact Devnet chain, administrator Profile, Template ID
`1`, Graduation Template, and Controller Adapter authorization. It submits no
transaction and prints the required confirmation. Open creation only after
reviewing that output:

```bash
./scripts/devnet-enable-meme-creation.sh \
  --apply \
  --confirm enable-meme-creation:1
```

For a deployment stored outside the default `.devnet` directory, pass the same
`--deployment`, `--env-file`, `--profile`, `--profile-dir`, and `--rest-url`
values used by the deployment environment. Multisig deployments must instead
use `scripts/multisig-build-payload.sh set-creation --enabled true`.

## Start the application

After successful publication:

```bash
export NODE_API_KEY="<your Aptos API key>"
./scripts/devnet-start.sh
```

`devnet-start.sh` validates the existing `.devnet/deployment.json`, loads the
safe profile environment when present, installs missing off-chain and frontend
dependencies, builds the frontend, and starts the combined API/UI server at
`http://127.0.0.1:3000`. Use `--install` to force a clean dependency install or
`--port <port>` to select another port.

For the recommended container deployment, keep publication on the host and run
the frontend/backend as separate Docker services:

```bash
./scripts/devnet-release.sh --start-docker
```

Use `--bind 0.0.0.0 --port 3300` explicitly in automation when desired.

Use `./scripts/devnet-docker-start.sh` to reuse an existing publication.
Architecture, secret handling, Bot startup, verification, and operations are
documented in `docs/devnet-docker.md`.

To publish and start the host runtime:

```bash
export NODE_API_KEY="<your Aptos API key>"
./scripts/devnet-release.sh --start-host
```

Use `--no-fund` when the isolated profile already has enough APT.

The API exposes this configuration through `/v1/config`. The frontend initializes Wallet Adapter with `Network.DEVNET`, uses the configured Devnet REST endpoint for views and confirmations, and discovers all registered market engines dynamically.

The public Aptos endpoint applies an anonymous-IP compute limit. `NODE_API_KEY`
is used only by the off-chain market projection service. The CLOB projection
does not scan transactions while the registry has zero markets and limits its
first event scan to the latest 1,000 ledger versions. Override that development
window with `CHAIN_PROJECTION_HISTORY_LIMIT`. Both CLOB and Meme projections
use `.devnet/projections.sqlite` by default and resume from their independent
durable checkpoints; see `sqlite-projections.md`. Production multi-replica
deployments should use a scalable highly available indexer.

The frontend supports two isolated chain-transaction modes. **Extension Wallet** is the default and uses the deployment REST URL from `/v1/config` for views and confirmation. **Web Wallet** is explicitly activated in **Settings** and uses its own browser-configured RPC URL, Bearer API key, and Ed25519 private key for reads and writes.

Start the service from the same shell that contains the key:

```bash
export NODE_API_KEY="<rotated Aptos node API key>"
./scripts/devnet-start.sh
```

### Extension Wallet mode

For every write transaction, the frontend passes only the AIP-62 entry-function payload directly to the connected wallet through `aptos:signAndSubmitTransaction` version `1.1.0`. The extension owns transaction construction, gas selection, simulation or preview, signing, and broadcast. The frontend does not call `/transactions/simulate`, construct a raw transaction, or submit signed bytes in this mode. After the extension returns a transaction hash, the frontend only polls the deployment REST endpoint for confirmation.

Wallet preview policy is controlled by the extension. The AIP-62 request used here has no `skipSimulation` option, so the DApp cannot suppress Petra or Nightly simulation. If a wallet cannot simulate or submit through its selected Devnet endpoint, switch the wallet to a working Devnet network or use the CLI scripts. Older `1.0.0` wallets are rejected because Wallet Adapter would otherwise build the raw transaction in the DApp; the frontend does not fall back to application-managed construction or signing.

### Web Wallet mode

Enable **Activate Web Wallet** in **Settings**, then provide the Devnet RPC URL, optional Bearer API key, and an Ed25519 private key. Saving performs these checks before activation:

1. The official `@aptos-labs/ts-sdk` derives the account address with `Ed25519PrivateKey` and `Account.fromPrivateKey`.
2. The SDK reads ledger information through the configured RPC and verifies that its chain ID matches the selected network.
3. The derived account and verified chain ID are displayed and saved with the Web Wallet configuration.

For each write, Web Wallet mode uses the official SDK to build the entry-function transaction, call `transaction.simulate.simple`, sign locally, call `signAndSubmitTransaction`, and wait for confirmation. A simulation that returns a Move failure stops the flow before signing and submission. If the simulation endpoint itself is unavailable (`Failed to fetch`, timeout, or HTTP 408/429/500/502/503/504), the frontend rebuilds a fresh transaction and submits it with a preset gas ceiling; market creation uses `1,000,000` gas units and other calls use `200,000`. Rebuilding prevents a slow simulation request from causing `TRANSACTION_EXPIRED`. It never opens or calls an extension wallet.

For RPC troubleshooting, browser DevTools logs `[Web Wallet] simulate payload` before simulation, followed by either `[Web Wallet] simulation request failed` and `[Web Wallet] rebuilt payload after simulation failure` or the normal confirmation. These diagnostics include the function, arguments, sender, sequence number, gas settings, expiration, and chain ID. They never include the private key, RPC API key, or signature.

The RPC API key and private key are stored unencrypted in this origin's browser `localStorage`. This mode is intended only for isolated local or test accounts. Any script running on the same origin can read those values. Never import a production account or an account holding valuable assets. Leaving the credential fields blank preserves saved values; the separate clear controls remove them.

Disabling **Activate Web Wallet** immediately restores Extension Wallet mode after reload. The saved Web Wallet credentials remain isolated and are not read by the extension transaction path; use the clear controls when they are no longer needed.

If a wallet reports `Cannot read properties of undefined (reading 'match')` while creating a market, close the wallet prompt and click **Retry market creation**; do not publish the token again. The pending token and market parameters are retained across a page refresh. Token publication and market creation remain two explicit wallet transactions so each operation has its own confirmation prompt.

If a read request begins with `Per anonymous IP rate limit exceeded`, wait for the quota window to reset or configure `NODE_API_KEY` for the off-chain service. This is an upstream quota response, not a Move abort.

Before signing a transaction:

- Switch the wallet extension to **Devnet**.
- Confirm the wallet address has Devnet APT for gas.
- Confirm the UI network label says **Devnet**.
- Confirm the module address matches `.devnet/deployment.json`.

The tested OKX browser extension currently reports Aptos `Mainnet` through AIP-62. Its transaction-screen selector switches between the Aptos and Movement ecosystems; it does not select Aptos Devnet. The frontend rejects this network mismatch before opening a transaction prompt. Use a wallet that reports Aptos `Devnet`, or use `scripts/create-test-market.sh` with the isolated Devnet profile for scripted testing.

### Nightly Devnet switching

Nightly exposes the AIP-62 `aptos:changeNetwork` feature. When a user explicitly connects Nightly, the frontend requests the deployment network using its current `chainId`, without injecting an RPC URL, then reads the wallet network back before enabling submissions. Nightly chooses the endpoint used for preview and submission. Approve both the connection and network-switch prompts when Nightly is not already on Devnet.

Do not hard-code the chain ID shown in a wallet documentation example. Aptos Devnet is periodically reset, so the frontend uses the chain ID returned by this deployment's `/v1/config` endpoint. An automatically restored wallet connection does not open a network-switch prompt on page load; if it reports the wrong network, disconnect and reconnect Nightly to make an explicit switch request.

## Create a TOKEN/APT market

A new package starts with zero markets. Use the deployment profile to publish a precision-aware token and atomically create its APT market:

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

The default `--creation-mode combined` calls `token_factory::create_token_and_apt_market`, so token publication, market registration, and order-book engine initialization commit or roll back together. Use `--creation-mode split` to call `create_token` first and `create_apt_market` second when separate confirmations or retryable market creation are preferred.

Alternatively, a connected Devnet wallet can use the frontend token-launch dialog. The token creator retains mint authority. When **Create a TOKEN / APT market** is selected, the frontend deliberately submits two transactions: the first calls the backward-compatible `token_factory::publish_token` with market creation disabled, then the user clicks **Create APT market (step 2)** to call `token_factory::create_apt_market`. Using `publish_token` keeps the frontend compatible with deployments from before the dedicated `create_token` entry function was added. The explicit second click keeps the two wallet confirmations separate. Pending market details are stored in the browser so a failed, cancelled, or refreshed market transaction can be retried without publishing a duplicate token. After both confirmations, the frontend and chain projection discover the new pair without snapshot changes.

## Deposit and trade

Deposit a Fungible Asset into the vault:

```bash
aptos move run \
  --profile trader \
  --function-id $SWAP_ADDRESS::swap_vault::deposit \
  --args address:$ASSET_METADATA u64:$AMOUNT \
  --assume-yes
```

Place a POST_ONLY maker order:

```bash
aptos move run \
  --profile maker \
  --function-id $SWAP_ADDRESS::swap_router::place_limit_order_with_client_id \
  --args \
    u64:$MARKET_ID \
    u64:$PRICE \
    u64:$BASE_SIZE \
    bool:$IS_BID \
    bool:true \
    string:maker-quote-1 \
    u32:20 \
  --assume-yes
```

Execute an exact-in IOC swap:

```bash
aptos move run \
  --profile trader \
  --function-id $SWAP_ADDRESS::swap_router::swap_exact_in \
  --args \
    u64:$MARKET_ID \
    bool:$IS_BUY \
    u64:$AMOUNT_IN \
    u64:$MIN_AMOUNT_OUT \
    u64:$LIMIT_PRICE \
    u32:20 \
  --assume-yes
```

For buys, `amount_in` is a quote budget including fees. For sells, it is base size. Exact-out buys use `swap_exact_out`, require a complete lot-aligned fill, and abort atomically when the quote spend exceeds `max_amount_in`.

## Post-deployment checks

- Open the publisher in Aptos Explorer with `network=devnet` and verify all package modules.
- Query `market_count`, `market_engine_exists`, and `market_engine_address` through the Devnet view API.
- Confirm `TokenPublished`, `MarketEngineCreated`, `OrderPlaced`, `FeeCollected`, and `SwapExecuted` events.
- Verify vault physical balances against available, reserved, and protocol fee balances.
- Keep publisher, maker, trader, Bot, and token-creator keys separate.
- Start with small deposits and conservative `max_match_limit` values.
