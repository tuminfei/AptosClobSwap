# Automated Market Test Bots

One process can run two independent workers: the CLOB worker maintains
two-sided order-book liquidity and submits test swaps, while the Meme worker
creates disposable launch tokens, trades their bonding curves, graduates them
to CLOB markets, and rotates to the next token. Both workers share one
transaction runtime so maker/taker account sequence numbers remain serialized.
Live mode supports Localnet and compatible Devnet deployments. The safe
dry-run default enables only the CLOB worker for one cycle.

## Shared Modules

- `bot/runtime.js`: shutdown signals, periodic worker scheduling, JSON logging,
  and atomic mode-`0600` state files.
- `bot/random.js`: reproducible seeded integer, bigint, and normal random
  samples.
- `bot/chain.js`: Aptos client construction, dependency/module preflight,
  package/framework Move views, simulation, signing, confirmation, event
  lookup, and per-account transaction queues.
- `bot/move-values.js`: stable scalar, option, and boolean decoding for Move
  views.
- `bot/config.js`: common network, signer, Gas, CLOB, and Meme risk limits.

Private keys stay in the process environment. State files contain order IDs,
launch IDs, inventory accounting, and completed market IDs, but never keys.
Use dedicated disposable Bot accounts: inventory reconciliation intentionally
treats their complete balance of the active Meme asset as tradable inventory.

## CLOB Worker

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

## Meme Worker

The Meme worker is enabled with `BOT_MEME_ENABLED=true` and requires live mode.
It uses the maker account as token creator and permissionless graduation keeper,
and the taker account as the curve trader:

1. Reads `meme_registry::launch_count` and calls
   `meme_launchpad::create_meme` with a unique test name and symbol.
2. Forces the first action to be a buy so the trader owns sellable inventory.
3. Chooses later buys and sells from a reproducible seeded distribution.
4. Quotes every trade on-chain and applies `BOT_MEME_SLIPPAGE_BPS` before
   submission.
5. Tracks token inventory from committed `CurveTrade` events and reconciles it
   with the trader's primary fungible store at startup and before every cycle.
   This repairs state automatically when a transaction commits immediately
   before a process or disk failure.
6. Calls permissionless `graduate` only when the launch is paused for the
   graduation threshold, never for an administrative pause.
7. Detects `CLOB_ACTIVE`, records the new market ID, clears the old launch
   state, creates a new Meme, and switches all later curve trades to it.

`GRADUATING` and emergency-paused launches are observed without submitting
transactions. `BOT_MEME_MAX_LAUNCHES=0` means unlimited rotation; use a positive
limit for bounded test runs.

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

Dry-run mode prints CLOB transaction payloads but never loads keys, signs, or
submits. The Meme worker is deliberately rejected in dry-run mode because its
state machine depends on committed launch and trade events.

## Localnet Live Mode

The normal local development command prepares and starts the Bot automatically:

```bash
./scripts/local-dev.sh
```

Localnet enables both workers by default. Override their generated settings
directly on startup when needed:

```bash
BOT_ORDER_INTERVAL_MS=5000 \
BOT_BATCH_ORDER_COUNT=20 \
BOT_MEME_INTERVAL_MS=4000 \
BOT_MEME_MAX_LAUNCHES=3 \
./scripts/local-dev.sh
```

The startup flow deterministically creates separate maker and taker accounts,
funds both with local APT, claims tBASE/tQUOTE wallet and vault balances, and
starts the CLOB and Meme workers in continuous live mode. Runtime credentials
are written with mode `0600` to the ignored `.localnet/bot.env` file. CLOB state
uses `.localnet/bot-state.json`, Meme rotation state uses
`.localnet/meme-bot-state.json`, and combined output is available at
`.localnet/bot.stdout.log`. Set `BOT_MEME_ENABLED=false` to run only CLOB.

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

Devnet publication leaves Meme creation disabled by design. Before setting
`BOT_MEME_ENABLED=true`, governance must deliberately enable the selected test
template and the global creation switch, both disposable accounts must have
enough Devnet APT, and `BOT_MEME_MAX_LAUNCHES` should be bounded. The Bot never
changes governance switches.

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

Meme-specific limits:

- `BOT_MEME_INTERVAL_MS`: target interval between Meme cycles, default `3000`.
- `BOT_MEME_MAX_CYCLES`: zero for continuous operation.
- `BOT_MEME_MAX_LAUNCHES`: maximum tokens created by this state file; zero is
  unlimited.
- `BOT_MEME_BUY_PROBABILITY`: buy probability after the first purchase.
- `BOT_MEME_MIN_BUY_OCTAS` / `BOT_MEME_MAX_BUY_OCTAS`: random APT input range.
- `BOT_MEME_MIN_SELL_BPS` / `BOT_MEME_MAX_SELL_BPS`: random share of tracked
  token inventory sold in one action.
- `BOT_MEME_SLIPPAGE_BPS`: quote protection for curve buys and sells.
- `BOT_MEME_AUTO_GRADUATE`: enables permissionless graduation after threshold
  pause.
- `BOT_MEME_ROTATE_ON_GRADUATION`: creates and switches to a new token after
  CLOB activation.
- `BOT_MEME_NAME_PREFIX`, `BOT_MEME_SYMBOL_PREFIX`, and `BOT_MEME_SEED`:
  reproducible test-token identity and action randomness.

`BOT_INTERVAL_MS` remains a compatibility alias for `BOT_ORDER_INTERVAL_MS`. Each replacement sub-batch is submitted before its matching old sub-batch is cancelled, so maker vault balances must temporarily cover one extra transaction batch. The interval is a target between cycle starts; when chain execution takes longer than the interval, the next cycle starts immediately after the current cycle finishes.

The Bot is a Localnet/Devnet test tool, not a production market-making strategy. It has no inventory skew, adaptive volatility estimator, oracle guard, loss limit, or profitability model.

All random values come from `BOT_SEED`, making each run reproducible. Prices remain tick-aligned and bounded by the anchor and per-cycle movement guards; quantities remain lot-aligned and bounded by their configured lot ranges.
