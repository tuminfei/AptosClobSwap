# Off-chain Services

This directory contains the BigInt reference quote engine, bounded Aptos chain projection, HTTP read service, trading Bot, frontend build integration, OpenAPI description, and PostgreSQL indexer schema.

## Run

From `aptos-move/aptos-clob-swap`:

```bash
npm ci --prefix offchain
npm ci --prefix frontend
npm --prefix offchain test
```

Use `./scripts/local-dev.sh`, `./scripts/devnet-start.sh`, or `./scripts/devnet-redeploy.sh` for a configured trading application. A direct `npm --prefix offchain start` builds the frontend and starts snapshot-backed quote/depth development mode unless `DEPLOYMENT_CONFIG` points to a generated deployment JSON.

Verify the target Aptos network before compiling or publishing:

```bash
npm --prefix offchain run check:network -- --network devnet
```

The command returns a non-zero status when required `0x5` or `0x7` modules/functions are missing.

Run one safe Bot strategy cycle without signing or submitting:

```bash
npm --prefix offchain run bot
```

Use `BOT_TRADE_PROBABILITY=1 npm --prefix offchain run bot` to force a randomized trade payload during dry-run verification. `./scripts/local-dev.sh` starts the funded Localnet live Bot automatically; Localnet/Devnet configuration and risk controls are documented in `../docs/bot.md`.

The server listens on `127.0.0.1:3000` by default. Configure it with:

- `HOST`
- `PORT`
- `DEPLOYMENT_CONFIG`, pointing to `.localnet/deployment.json` or `.devnet/deployment.json`
- `NODE_API_KEY` or `APTOS_API_KEY`, used only for upstream Aptos requests
- `CHAIN_PROJECTION_HISTORY_LIMIT`, bounding the initial committed-transaction scan
- `ORDERBOOK_SNAPSHOT`, pointing to a JSON snapshot with the same shape as `data/orderbook.example.json`

The same server hosts the trading interface at `http://127.0.0.1:3000/`.

Example requests:

```bash
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/v1/config
curl http://127.0.0.1:3000/v1/markets
curl "http://127.0.0.1:3000/v1/vault/balance?owner=$OWNER_ADDRESS&asset=$ASSET_METADATA_ADDRESS"
curl http://127.0.0.1:3000/v1/markets/0/status
curl 'http://127.0.0.1:3000/v1/markets/0/candles?interval=1m&limit=120'
curl 'http://127.0.0.1:3000/v1/markets/0/depth?limit=10'
curl 'http://127.0.0.1:3000/v1/markets/0/quote?side=buy&amount_in=220&limit_price=200'
curl 'http://127.0.0.1:3000/v1/markets/0/quote/exact-out?side=buy&amount_out=100&max_amount_in=220&limit_price=200'
```

All chain-sized integers are accepted and returned as decimal strings. The quote engine uses `BigInt` and mirrors the Move MVP's floor rounding for settlement and per-fill fees.

With live deployment configuration, the server discovers all registry markets and router engines from chain views. Orders and swaps are projected independently per engine, so newly launched token/APT markets require no snapshot configuration changes.

The live service also exposes signer-filtered open orders, Vault available/reserved balances, and factory IDs used by the frontend's retryable two-step token/market flow. It remains a read model and never receives wallet private keys or submits user trades. The only write-like HTTP helper is the Localnet-only APT Faucet proxy.

The JSON snapshot is a development adapter. A production indexer should populate `schema.sql` from the module events documented in `../docs/events.md` and expose the same in-memory market shape to the quote engine.

The candle endpoint aggregates projected `SwapExecuted` events into OHLCV buckets. Supported intervals are `1m`, `5m`, `10m`, `30m`, `1h`, and `1d`; timestamps are Unix milliseconds encoded as decimal strings.
