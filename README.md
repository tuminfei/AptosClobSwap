# Aptos CLOB Swap

Aptos CLOB Swap is an open AI-assisted Move project for building a swap product on top of the `0x5::aptos_trading` framework.

The product goal is simple: provide a familiar one-click swap experience while using Aptos' central limit order book primitives for price discovery, matching, and liquidity. Users interact with a swap router; makers and liquidity operators interact with limit-order and bulk-quote APIs.

## Project Shape

The first implementation target is a minimal single-pair CLOB swap that supports:

- Market-style exact-in swaps using IOC orders.
- Atomic exact-out buys with full-fill and maximum-input guarantees.
- Maker limit orders using GTC or POST_ONLY orders.
- A clearinghouse layer for balance checks, settlement, fee accounting, and cleanup callbacks.
- Events and indexer-friendly state for quotes, fills, order status, and swap history.

## Why CLOB Swap

Traditional AMM swaps price trades against a liquidity curve. This project instead maps swap intent to order-book execution:

- A user swap becomes a taker order.
- A liquidity provider quote becomes a maker order.
- Slippage protection becomes a limit price or minimum output check.
- Partial fills are handled through IOC semantics.

This makes the UI feel like a swap while the execution model remains a full on-chain order book.

## Key Dependencies

- `AptosTrading` at `0x5`: order IDs, order types, time-in-force, match details, and shared trading primitives.
- `AptosExperimental` at `0x7`: market, order placement, order book, and clearinghouse callback scaffolding used as the first implementation reference.
- `AptosFramework`: fungible asset, object, event, account, timestamp, and framework utilities.

## Modules

- `swap_market_registry`: implemented; creates and stores immutable FA market configuration.
- `swap_vault`: implemented; manages deposited FA balances and reserved maker liquidity.
- `swap_clearinghouse`: implemented; validates orders and connects matching callbacks to vault settlement.
- `swap_router`: implemented; stores market engines and exposes exact-in IOC swaps, exact-out IOC buys, limit-order, cancellation, and best-price APIs.
- `swap_events`: implemented; provides the stable product and indexer event contract.
- `swap_math`: implemented; handles checked quote, fee, tick, and lot calculations.
- `test_faucet`: implemented for Localnet; creates tBASE/tQUOTE and funds both wallet and trading-vault balances.

## Repository Map

- `Move.toml`: Move package configuration and framework dependencies.
- `docs/architecture.md`: detailed architecture and execution flows.
- `docs/implementation-plan.md`: milestone breakdown.
- `docs/events.md`: stable event schemas and indexer guidance.
- `docs/security-review.md`: MVP security invariants, evidence, and follow-up work.
- `docs/devnet.md`: compatible-network publication and transaction examples.
- `docs/network-compatibility.md`: automated dependency gate and public-network status.
- `docs/bot.md`: dry-run and Devnet random-trade/liquidity Bot operations.
- `docs/local-development.md`: one-command Localnet deployment and startup.
- `offchain/`: PostgreSQL schema and dependency-free quote/depth API.
- `offchain/bot/`: dry-run and Devnet live liquidity/test-trading Bot.
- `frontend/`: responsive swap, maker, cancellation, and depth interface.
- `TODO.md`: actionable engineering backlog.
- `CONTRIBUTING.md`: contribution rules for AI and human collaborators.
- `sources/README.md`: intended Move module layout.
- `tests/README.md`: test strategy and expected scenarios.

## Development Commands

From `aptos-move/aptos-clob-swap`:

```bash
aptos move compile --named-addresses aptos_clob_swap=<your_address>
aptos move test --named-addresses aptos_clob_swap=<your_address>
```

From the repository root, when using the Aptos Core toolchain or a locally built CLI:

```bash
./target/debug/aptos move compile --package-dir aptos-move/aptos-clob-swap --named-addresses aptos_clob_swap=<your_address>
./target/debug/aptos move test --package-dir aptos-move/aptos-clob-swap --named-addresses aptos_clob_swap=<your_address>
cargo test -p aptos-framework
```

Run the off-chain reference service:

```bash
cd aptos-move/aptos-clob-swap/offchain
npm ci
npm test
npm start
```

Run the complete local environment, publish the Move package, and serve the
frontend at `http://127.0.0.1:3000`:

```bash
./scripts/local-dev.sh
```

See `docs/local-development.md` for detached mode, individual deployment
steps, endpoints, and reset behavior.

No framework `.move` source is modified by this package. If future work changes files under `aptos-move/framework/`, rebuild cached packages as required by the repository instructions.

## Current Status

Status: the Move MVP, event contract, indexer schema, quote/depth API, Localnet deployment and Faucet automation, Devnet runbook and dependency gate, operational frontend, Aptos Wallet Adapter Core integration, and bounded trading/liquidity Bot are implemented and tested.

The next production-readiness work is live indexer integration, Devnet deployment configuration, independent Move review, and resolution of upstream wallet-adapter dependency advisories.
