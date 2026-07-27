# Off-chain Services

This directory contains the BigInt reference quote engine, durable SQLite CLOB
and Meme projections, HTTP read service, CLOB/Meme test Bot workers, frontend build
integration, OpenAPI description, and PostgreSQL scale-out schema.

## Run

From `aptos-move/aptos-clob-swap`:

```bash
npm ci --prefix offchain
npm ci --prefix frontend
npm --prefix offchain test
```

Use `./scripts/localnet-release.sh`, `./scripts/devnet-start.sh`, or `./scripts/devnet-release.sh` for a configured trading application. A direct `npm --prefix offchain start` builds the frontend and starts snapshot-backed quote/depth development mode unless `DEPLOYMENT_CONFIG` points to a generated deployment JSON.

Verify the target Aptos network before compiling or publishing:

```bash
npm --prefix offchain run check:network -- --network devnet
```

The command returns a non-zero status when required `0x5` or `0x7` modules/functions are missing.

Refresh the Meme V2 audit manifest and inspect release readiness without
submitting transactions:

```bash
npm run audit:meme-v2
npm run prepare:meme-v2-audit-handoff
npm run prepare:meme-v2-release
npm run check:meme-v2-audit-findings -- --register ../.release/meme-v2-audit-findings.json
npm run check:meme-v2-canary-admission -- --canary-config ../config/meme-v2.devnet-canary.json
npm run check:meme-v2-readiness -- --allow-blocked
```

The audit handoff command exports read-only Move source from the frozen Git
commit and writes a checksummed inventory under `.audit/handoff/`; verify it
with `check:meme-v2-audit-handoff -- --handoff-dir <path>`. Release preparation
creates owner-only files and never overwrites existing review work. The
findings command derives release-blocking P0/P1/P2 counts from the itemized
external audit register; the auditor attestation must bind the register's exact
SHA-256. Canary admission binds all reviewed audit inputs to the current clean
Move scope before the deployment script accesses a signer or RPC. The readiness
inventory keeps Localnet rehearsal evidence separate
from the independent audit and Devnet artifacts required by the final
`check:meme-v2-release` gate. Omit `--allow-blocked` when missing release
evidence should produce a non-zero status.

After an admitted Devnet canary has been deployed with creation closed, prepare
its non-overwriting operator record with public actor addresses:

```bash
npm run prepare:meme-v2-canary-run -- \
  --actor 0x<operator-address> \
  --actor 0x<trader-address>
```

The schema-v2 record binds the audit artifacts, canary config, deployment, and
actors without reading a key or contacting RPC. The evidence builder verifies
those bindings locally before its first Devnet request.

Run one safe Bot strategy cycle without signing or submitting:

```bash
npm --prefix offchain run bot
```

Use `BOT_TRADE_PROBABILITY=1 npm --prefix offchain run bot` to force a
randomized CLOB trade payload during dry-run verification.
`./scripts/local-dev.sh` starts both funded Localnet workers automatically; the
Meme worker creates, trades, graduates, and rotates disposable test launches.
Localnet/Devnet configuration and risk controls are documented in
`../docs/bot.md`.

The server listens on `127.0.0.1:3000` by default. Configure it with:

- `HOST`
- `PORT`
- `DEPLOYMENT_CONFIG`, pointing to `.localnet/deployment.json` or `.devnet/deployment.json`
- `NODE_API_KEY` or `APTOS_API_KEY`, used only for upstream Aptos requests
- `CHAIN_PROJECTION_HISTORY_LIMIT`, bounding the initial committed-transaction scan
- `PROJECTION_SQLITE_PATH`, enabling durable CLOB and Meme projections in one SQLite file
- `MEME_SQLITE_PATH`, retained as a deprecated compatibility fallback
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

The health response includes lightweight CLOB/Meme processor checkpoint and
row-count status. Run a full read-only SQLite integrity report with:

```bash
npm run inspect:projections -- --file ../.devnet/projections.sqlite --json
```

Create a verified online backup, or restore it after stopping the backend:

```bash
npm run backup:projections -- \
  --file ../.devnet/projections.sqlite \
  --output ../.devnet/backups/projections.sqlite
npm run restore:projections -- \
  --backup ../.devnet/backups/projections.sqlite \
  --file ../.devnet/projections.sqlite \
  --confirm-stopped
npm run compact:projections -- \
  --file ../.devnet/projections.sqlite \
  --confirm-stopped
```

Restore archives the replaced database and WAL/SHM files before installing the
verified snapshot. Compaction creates another verified backup before reclaiming
free pages. See `../docs/sqlite-projections.md` for retention behavior and
direct-run/Docker procedures.

All chain-sized integers are accepted and returned as decimal strings. The quote engine uses `BigInt` and mirrors the Move MVP's floor rounding for settlement and per-fill fees.

With live deployment configuration, the server discovers all registry markets and router engines from chain views. Orders and swaps are projected independently per engine, so newly launched token/APT markets require no snapshot configuration changes.

The live service also exposes signer-filtered open orders, Vault available/reserved balances, and factory IDs used by the frontend's retryable two-step token/market flow. It remains a read model and never receives wallet private keys or submits user trades. The only write-like HTTP helper is the Localnet-only APT Faucet proxy.

The JSON snapshot is a development adapter. Configured deployments persist
CLOB and Meme projections in the SQLite store documented in
`../docs/sqlite-projections.md`. A multi-replica production indexer should
populate `schema.sql` from the module events documented in `../docs/events.md`
and expose the same market shape to the quote engine.

The candle endpoint aggregates projected `SwapExecuted` events into OHLCV buckets. Supported intervals are `1m`, `5m`, `10m`, `30m`, `1h`, and `1d`; timestamps are Unix milliseconds encoded as decimal strings.
