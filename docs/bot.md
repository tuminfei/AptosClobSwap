# Trading And Liquidity Bot

The Bot provides repeatable random trade testing and simple two-sided liquidity maintenance for Aptos CLOB Swap. Live mode supports the scripted Localnet and compatible Devnet deployments; dry-run mode runs one cycle by default.

## Behavior

Each cycle:

1. Reads the best bid and ask from the local depth API in dry-run mode or from on-chain router views in live mode.
2. Generates a seeded mean-reverting midpoint, bounded random spread, and per-level price jitter.
3. Samples independent bid/ask sizes from a small-order-biased lot distribution.
4. Places the configured number of POST_ONLY bid and ask orders in atomic, Gas-bounded batch transactions around the randomized midpoint.
5. Interleaves each replacement sub-batch with cancellation of the corresponding previous client-order IDs, keeping liquidity live without temporarily doubling the entire book; missing or already-filled IDs are skipped safely.
6. Randomly submits an exact-in buy, exact-in sell, or exact-out buy with a bounded random lot size from a separate taker account.
7. Simulates every live transaction before signing, waits for execution, and records active client-order IDs in a mode-`0600` state file.

Using separate maker and taker accounts is required because the market disables self-trading.

When an administrator pauses a market, the Bot skips liquidity and trade cycles without exiting. Transient cycle failures are logged and retried on the next interval, so Localnet stays available and quoting resumes automatically after the market is reopened.

## Dry Run

Start the quote service in one terminal:

```bash
cd aptos-move/aptos-clob-swap/offchain
npm ci
npm start
```

Run one strategy cycle in another terminal:

```bash
cd aptos-move/aptos-clob-swap/offchain
npm run bot
```

Dry-run mode prints transaction payloads but never loads keys, signs, or submits.

## Localnet Live Mode

The normal local development command prepares and starts the Bot automatically:

```bash
./scripts/local-dev.sh
```

Override the generated Localnet Bot settings directly on startup when needed:

```bash
BOT_ORDER_INTERVAL_MS=5000 BOT_BATCH_ORDER_COUNT=20 ./scripts/local-dev.sh
```

The startup flow deterministically creates separate maker and taker accounts,
funds both with local APT, claims tBASE/tQUOTE wallet and vault balances, and
starts the Bot in continuous live mode. Runtime credentials are written with
mode `0600` to the ignored `.localnet/bot.env` file. Bot output is available at
`.localnet/bot.stdout.log`.

Stop the Bot, application, and Localnet together with `Ctrl-C`, or from another
terminal:

```bash
./scripts/local-dev-stop.sh
```

Local live mode requires `BOT_NETWORK=local`, `BOT_CONFIRM_LIVE=LOCAL_ONLY`,
and the actual Localnet chain ID. These values are generated from
`.localnet/deployment.json`; no manual private-key configuration is required.

## Devnet Live Mode

Copy `bot.env.example` to a private shell environment and set the published module address, market parameters, and two separately funded private keys. Both accounts must deposit the required assets into `swap_vault` before starting.

```bash
set -a
source ./bot.env
set +a
npm run check:network
npm run bot
```

Live mode requires:

- `BOT_MODE=live`
- `BOT_NETWORK=devnet`
- `BOT_CONFIRM_LIVE=DEVNET_ONLY`
- `BOT_CHAIN_ID=<current .devnet/deployment.json chainId>`
- `BOT_MODULE_ADDRESS=<published Devnet address>`
- `BOT_MAKER_PRIVATE_KEY=<private key>`
- `BOT_TAKER_PRIVATE_KEY=<different private key>`

Set `BOT_MAX_CYCLES=0` for continuous operation. Keep `BOT_CLEANUP_ON_EXIT=true` while testing; it cancels tracked quotes after a bounded run or shutdown. Set it to `false` only when intentionally leaving liquidity resting after the process exits.

## Risk Limits

- `BOT_ORDER_SIZE`: size of each maker quote.
- `BOT_ORDER_INTERVAL_MS`: target interval between cycle start times, minimum 1000 ms and default 2000 ms. If a cycle takes longer, the next cycle starts immediately.
- `BOT_BATCH_ORDER_COUNT`: exact number of randomized maker orders submitted per cycle, from 2 to 100 and defaulting to 50. Even values are split evenly between bids and asks.
- `BOT_ORDER_TX_BATCH_SIZE`: number of orders per on-chain transaction, from 1 to 100 and defaulting to 10. A cycle still generates `BOT_BATCH_ORDER_COUNT` orders; this smaller execution batch keeps Localnet transactions inside its 200000 Gas limit.
- `BOT_MAX_GAS_AMOUNT`: transaction Gas ceiling, defaulting to 200000 for the scripted Localnet.
- `BOT_SIMULATION_TIMEOUT_MS`: simulation deadline, defaulting to 2000 ms. Devnet always rejects a timeout; Localnet may submit after the deadline to work around its `BigOrderedMap` split simulation stall, then still waits for committed execution success.
- `BOT_MIN_ORDER_LOTS` / `BOT_MAX_ORDER_LOTS`: random maker-size range, biased toward smaller orders.
- `BOT_LEVELS`: number of bid and ask levels.
- `BOT_SPREAD_BPS`: compatibility baseline when a random spread range is omitted.
- `BOT_MIN_SPREAD_BPS` / `BOT_MAX_SPREAD_BPS`: bounded random spread range.
- `BOT_PRICE_VOLATILITY_TICKS`: standard deviation of the seeded normal price shock.
- `BOT_PRICE_MEAN_REVERSION_BPS`: strength pulling each midpoint toward the anchor.
- `BOT_MAX_CYCLE_MOVE_BPS`: maximum reference-price movement in one cycle.
- `BOT_LEVEL_JITTER_TICKS`: maximum independent price jitter per level.
- `BOT_MAX_PRICE_DEVIATION_BPS`: stop quoting when midpoint moves too far from the configured anchor.
- `BOT_TRADE_SIZE`: maximum base size used by randomized tests.
- `BOT_MIN_TRADE_LOTS` / `BOT_MAX_TRADE_LOTS`: random test-trade size range.
- `BOT_TRADE_PROBABILITY`: probability of one test trade per cycle, from `0` to `1`.
- `BOT_MAX_MATCH_LIMIT`: on-chain fill/cancel work bound.

`BOT_INTERVAL_MS` remains a compatibility alias for `BOT_ORDER_INTERVAL_MS`. Each replacement sub-batch is submitted before its matching old sub-batch is cancelled, so maker vault balances must temporarily cover one extra transaction batch. The interval is a target between cycle starts; when chain execution takes longer than the interval, the next cycle starts immediately after the current cycle finishes.

The Bot is a Localnet/Devnet test tool, not a production market-making strategy. It has no inventory skew, adaptive volatility estimator, oracle guard, loss limit, or profitability model.

All random values come from `BOT_SEED`, making each run reproducible. Prices remain tick-aligned and bounded by the anchor and per-cycle movement guards; quantities remain lot-aligned and bounded by their configured lot ranges.
