# Local Development

The project includes scripts for running a fresh Aptos Localnet, publishing the
Move package, and starting the API and frontend on port 3000.
For the complete Localnet and Devnet script catalog, safety classification, and
command examples, see `docs/scripts.md`.

## One-command release

From `aptos-move/aptos-clob-swap`:

```bash
./scripts/localnet-release.sh
```

The release script performs these steps and leaves the environment running in
detached mode:

1. Uses `target/release/aptos` when available to avoid slow Debug-node cryptographic precomputation, otherwise uses or builds `target/debug/aptos`. Set `APTOS_BIN` to override the selection.
2. Starts a deterministic Localnet and waits for REST and Faucet readiness.
3. Verifies the required `0x5` and `0x7` trading ABIs.
4. Creates and funds a deterministic local-only deployer.
5. Compiles and runs all Move tests, then publishes the package.
6. Writes `.localnet/deployment.json` and starts the application on port 3000.
7. Creates funded maker/taker accounts and starts the live CLOB liquidity and
   Meme launch/trading workers.
8. Verifies the deployment record, CLOB and Meme modules, API health, and Bot process.

Use the foreground development variant when logs should stay attached to the
terminal:

```bash
./scripts/local-dev.sh
```

For contracts without API, frontend, or Bot:

```bash
./scripts/localnet-release.sh --contracts-only
```

Missing npm dependencies are installed from the lockfiles with the local cache
preferred and up to three attempts. Set `APTOS_LOCAL_NPM_INSTALL_ATTEMPTS` to
change that retry limit when working behind an unreliable proxy.

## Create additional test markets

With Localnet deployed, run the interactive market creator:

```bash
aptos-move/aptos-clob-swap/scripts/create-test-market.sh
```

The script publishes a Fungible Asset and atomically creates its `TOKEN/APT` market. It prompts for token metadata, decimals, initial supply, minimum price increment, minimum order size, and taker fee. The original creator profile retains mint authority.

Atomic creation is the default. Pass `--creation-mode split` to submit token creation and market creation as two transactions; if the second transaction fails, the script prints the token ID that can be retried with `token_factory::create_apt_market`.

Create three markets non-interactively for multi-market testing:

```bash
aptos-move/aptos-clob-swap/scripts/create-test-market.sh \
  --no-prompt \
  --name "Batch Test Token" \
  --symbol BTT \
  --decimals 6 \
  --supply 5000000 \
  --price-step 0.0001 \
  --size-step 0.01 \
  --fee-bps 30 \
  --count 3
```

Use `--dry-run` to validate decimal conversion and inspect the generated Aptos CLI commands without submitting transactions.

The default foreground mode keeps the Bot, application, and Localnet alive and
stops all three on `Ctrl-C`. To start in detached mode in a regular terminal,
run:

```bash
APTOS_LOCAL_DETACH=1 ./scripts/local-dev.sh
```

Running `local-dev.sh` again is supported: it first stops the existing
script-managed Bot, application, and Localnet, waits for their ports to close,
and only then starts the new deployment.

Stop detached services with:

```bash
./scripts/local-dev-stop.sh
```

## Individual steps

```bash
./scripts/localnet-start.sh
./scripts/localnet-deploy.sh
```

`localnet-deploy.sh` can be rerun against an already running Localnet. The
application reads the generated deployment file through `/v1/config`, so the
frontend automatically uses the local module address and network.

## Endpoints

| Service | URL |
| --- | --- |
| Application and frontend | `http://127.0.0.1:3000` |
| Application health | `http://127.0.0.1:3000/health` |
| Aptos REST | `http://127.0.0.1:8080/v1` |
| Aptos Faucet | `http://127.0.0.1:8081` |
| Localnet readiness | `http://127.0.0.1:8070/` |

## Local Faucet

Connect an Aptos wallet configured for the local network, then open **Faucet**
in the application header. The panel provides:

- `1 APT` per request from the Localnet Faucet for transaction gas.
- `100,000 tBASE` in the wallet and another `100,000 tBASE` in the trading vault.
- `1,000,000 tQUOTE` in the wallet and another `1,000,000 tQUOTE` in the trading vault.

The trading-token claim is one wallet transaction. Market 0 is initialized
automatically for `tBASE/tQUOTE`, so the deposited vault balance can be used
immediately for swaps and maker orders. Claims are intentionally unlimited and
must only be used on Localnet.

The Localnet data, logs, deployment output, and deterministic test key live in
the ignored `.localnet/` directory. The key is insecure by design and must
never be used on Devnet, Testnet, or Mainnet.

The combined Bot log is `.localnet/bot.stdout.log`. Its generated maker/taker
credentials are local-only and stored in `.localnet/bot.env` with mode `0600`.
CLOB order state is `.localnet/bot-state.json`; current Meme launch, inventory,
graduated markets, and rotation state are stored separately in
`.localnet/meme-bot-state.json`.

Run the complete real Web Wallet and page interaction suite with:

```bash
./scripts/test-local-web-wallet.sh
```

See `docs/local-web-wallet-testing.md` for the operation matrix, page-only
command, fresh-chain options, and manual **Activate Web Wallet** settings.

By default, a stopped Localnet is reset on startup to avoid stale ledger-time
failures. Set `APTOS_LOCALNET_FORCE_RESTART=0` to preserve an existing node
database when deliberately testing restart behavior.

The CLOB and Meme read projections share
`.localnet/projections.sqlite`. Because `local-dev.sh` creates a fresh ledger,
it removes the previous projection before starting the backend. Direct Devnet
and Docker processes retain their projection checkpoint across restarts; see
`sqlite-projections.md`.
