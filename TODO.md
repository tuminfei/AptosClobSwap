# Aptos CLOB Swap TODO

This backlog is written so AI agents and human contributors can pick up scoped tasks without re-deriving the whole design.

## Milestone 0: Project Foundations

- [x] Create Move package configuration.
- [x] Document product goal and CLOB-based swap model.
- [x] Define module boundaries.
- [x] Define implementation milestones and test strategy.
- [ ] Choose the initial Devnet deployment address for `aptos_clob_swap`; Localnet uses the deterministic script-generated address.
- [x] Confirm target network support: Devnet is compatible; Testnet and Mainnet are blocked by missing `0x7` modules as of 2026-07-10.
- [x] Decide initial asset standard support: Fungible Asset only for MVP; isolate Coin support for a later adapter.

## Milestone 1: Market Registry

- [x] Create `swap_market_registry.move`.
- [x] Define `MarketId` and `MarketConfig`.
- [x] Store base asset, quote asset, price scale, size scale, tick size, lot size, and fee bps.
- [x] Add `create_market` admin entry function.
- [x] Add read helpers for market config.
- [x] Emit `MarketCreated`.
- [x] Unit test duplicate market creation.
- [x] Unit test invalid tick/lot/fee parameters.

## Milestone 2: Vault and Balance Model

- [x] Create `swap_vault.move`.
- [x] Define per-user balances by asset.
- [x] Add `deposit`.
- [x] Add `withdraw`.
- [x] Add internal `reserve_for_order`.
- [x] Add internal `release_order_reserve`.
- [x] Add internal settlement transfers for available and reserved balances.
- [x] Unit test deposit and withdraw.
- [x] Unit test insufficient available balance.
- [x] Unit test reserve and release.

## Milestone 3: Clearinghouse

- [x] Create `swap_math.move` with checked quote, fee, tick, and lot calculations.
- [x] Create `swap_clearinghouse.move`.
- [x] Define order metadata used by the market callbacks.
- [x] Implement callback builder returning `MarketClearinghouseCallbacks`.
- [x] Implement `validate_order_placement`.
- [x] Implement `place_maker_order`.
- [x] Implement `settle_trade`.
- [x] Implement `cleanup_order`.
- [x] Implement `decrease_order_size`.
- [x] Add fee calculation.
- [x] Unit test full fill settlement.
- [x] Unit test partial fill settlement.
- [x] Unit test settlement failure and cleanup behavior.

## Milestone 4: Swap Router

- [x] Create `swap_router.move` and persist one `0x7::Market` per market ID.
- [x] Implement `swap_exact_in` with IOC limit orders.
- [x] Implement atomic exact-out buys and explicitly reject unsafe exact-out sell semantics.
- [x] Implement `place_limit_order`.
- [x] Implement `cancel_order`.
- [x] Add best bid and best ask quote views.
- [x] Enforce `min_amount_out`.
- [x] Enforce `max_match_limit`.
- [x] Unit test full exact-in swap.
- [x] Unit test partial exact-in swap.
- [x] Unit test slippage failure.
- [x] Unit test empty book behavior.

## Milestone 5: Events and Indexer Contract

- [x] Create `swap_events.move`.
- [x] Emit `SwapExecuted`.
- [x] Emit `OrderPlaced`.
- [x] Emit `OrderCancelled`.
- [x] Emit `FeeCollected`.
- [x] Emit `SettlementFailed`.
- [x] Document event schemas for indexer consumers.
- [x] Add tests that decode and verify emitted events.

## Milestone 6: Maker and Liquidity Operations

- [x] Add maker-only POST_ONLY order entry.
- [x] Add GTC limit order entry.
- [x] Keep bulk quote support disabled for MVP; callbacks reject it explicitly.
- [x] Add maker reserve accounting.
- [x] Add safe place and cancel-by-client-order-id entry functions.
- [x] Keep maker fee and rebate at zero for MVP.
- [x] Test maker order lifecycle.
- [x] Test self-trade prevention policy.

## Milestone 7: Frontend and Off-chain Services

- [x] Define indexer schema for markets, orders, fills, swaps, fees, and candles.
- [x] Implement dependency-free exact-in quote API reference.
- [x] Implement fully fillable exact-out buy quote API reference.
- [x] Implement order-book depth API reference.
- [x] Implement responsive swap UI against the quote API.
- [x] Implement maker order and client-ID cancellation UI.
- [x] Integrate Aptos Wallet Adapter Core with AIP-62 discovery and standard transaction submission.
- [x] Add Devnet deployment guide, dependency gate, and transaction examples.

## Security Review Checklist

Evidence and remaining production follow-ups are recorded in `docs/security-review.md`.

- [x] No unchecked arithmetic in price, size, quote, or fee calculations.
- [x] Slippage checks run after actual fills and before final success.
- [x] Cleanup callbacks cannot leak reserved funds.
- [x] Maker reserve cannot be double-spent.
- [x] User withdrawals only use available, not reserved, balance.
- [x] Settlement fails closed.
- [x] Event data does not imply success before settlement succeeds.
- [x] All admin capabilities are explicitly stored and access-controlled.
- [x] No framework or consensus-critical source is modified by this package.
- [x] Document the minimal Aptos native 3/5 package deployment and Treasury
  operating plan.
- [x] Add deterministic Package/admin/Treasury payload manifests and
  per-Owner multisig proposal helpers with dry-run defaults.
- [x] Add one fail-closed Devnet audit wrapper for immutable handoff preparation,
  external report-byte verification, findings/attestation admission, and
  read-only release preflight.
- [x] Rehearse a fresh Localnet publication from a 3/5 multisig, including
  explicit 1/2/3-vote threshold assertions, admin state restoration, and small
  APT/FA Treasury payouts.
- [ ] Accrue a real Meme Launch protocol fee on Localnet and archive a
  multisig `claim-protocol-fee` execution and balance reconciliation.
- [ ] Publish the audited Devnet canary from a 3/5 multisig and archive the
  proposal payload hashes, approvals, execution hashes, and reconciliation.

## Milestone 8: Trading And Liquidity Bot

- [x] Add deterministic random exact-in and exact-out test actions.
- [x] Add multi-level POST_ONLY bid/ask liquidity maintenance.
- [x] Cancel and replace tracked client-order IDs each cycle.
- [x] Require separate maker and taker accounts in live mode.
- [x] Simulate every live transaction before submission.
- [x] Restrict live mode to a compatible Devnet deployment.
- [x] Add order-size, level-count, spread, match, trade-size, and anchor-price guards.
- [x] Persist active live order IDs without persisting private keys.
- [x] Keep dry-run as the bounded default and document live operation.
- [x] Extract shared shutdown, scheduling, random, Move decoding, state, and
  Aptos transaction modules.
- [x] Serialize CLOB and Meme submissions that share one signer account.
- [x] Add a Meme worker that creates test launches and randomly buys/sells on
  the bonding curve.
- [x] Detect threshold pause, graduate permissionlessly, and rotate to a new
  Meme after CLOB activation.
- [x] Persist Meme launch/inventory/market state independently from CLOB orders.
- [x] Reconcile persisted Meme inventory with the trader's on-chain fungible
  asset balance after restarts and before trade decisions.

## Milestone 9: Local Development Environment

- [x] Add deterministic Aptos Localnet startup and readiness checks.
- [x] Verify the required `0x5` and `0x7` trading ABIs before deployment.
- [x] Create and fund an ignored local-only deployment profile.
- [x] Compile, test, publish, and verify the Move package with one command.
- [x] Generate runtime deployment configuration for the API and frontend.
- [x] Add foreground, detached, and stop lifecycle commands.
- [x] Add a frontend Localnet Faucet for APT, tBASE, and tQUOTE.
- [x] Fund wallet and trading-vault balances in one test-token claim.
- [x] Initialize the local tBASE/tQUOTE market during deployment.
- [x] Support live Bot execution against the scripted Localnet chain ID.
- [x] Start and stop the trading/liquidity Bot with the local development lifecycle.

## Milestone 10: Market Safety Controls

- [x] Add an admin-controlled market pause state and status-change event.
- [x] Reject new maker orders and swaps while a market is paused.
- [x] Keep order cancellation and vault withdrawal available while paused.
- [x] Expose the on-chain market status through the quote API.
- [x] Disable new trading actions and display pause state in the frontend.
- [x] Display average and worst execution prices in quote previews.

## Milestone 11: Market Time Series

- [x] Rebuild recent trade history from committed `SwapExecuted` events.
- [x] Aggregate price and volume into 1m, 5m, 10m, 30m, 1h, and 1d OHLCV candles.
- [x] Expose a bounded candle API with interval and limit validation.
- [x] Add a responsive frontend price and volume chart with interval controls.
- [x] Add candle hover details and empty-history state.
- [x] Overlay a closing-trade price fluctuation curve on the OHLCV chart.

## Milestone 12: Randomized Market Simulation

- [x] Add seeded normal price shocks with anchor mean reversion.
- [x] Bound random midpoint movement per cycle and against the anchor.
- [x] Randomize spread and per-level prices while preserving non-crossing Tick alignment.
- [x] Randomize maker and test-trade sizes with a small-order-biased Lot distribution.
- [x] Keep every random run reproducible from `BOT_SEED`.
- [x] Add deterministic and boundary tests for randomized plans.

## Milestone 13: High-Frequency Batch Quotes

- [x] Add an atomic, bounded Move entry function for up to 100 POST_ONLY orders.
- [x] Add tolerant batch cancellation that skips missing or already-filled client-order IDs.
- [x] Add configurable order-cycle frequency with a 2000 ms default.
- [x] Add configurable random batch size with a 50-order default.
- [x] Split each 50-order cycle into bounded transactions that fit the Localnet block Gas limit.
- [x] Interleave replacement and cancellation sub-batches and handle Localnet-only split simulation stalls.
- [x] Schedule cycles by start time so transaction latency does not add an extra interval.
- [x] Add Move and off-chain tests for batch payloads, limits, and two-sided generation.
