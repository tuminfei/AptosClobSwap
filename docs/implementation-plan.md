# Implementation Plan

## Guiding Principle

Build the smallest useful CLOB swap first: one pair, pre-funded vault, exact-in IOC swaps, and maker limit orders.

Avoid advanced routing, cross-margin, leverage, and multi-hop behavior until the settlement and reserve model is proven.

## Phase 0: Foundation

Deliverables:

- Move package initialized.
- Architecture documented.
- TODO backlog created.
- Test strategy documented.

Exit criteria:

- New contributors can understand what to build first.
- Dependencies and module responsibilities are clear.

## Phase 1: Market and Config

Deliverables:

- `swap_market_registry.move`
- `MarketId`
- `MarketConfig`
- `create_market`
- config read helpers
- `MarketCreated` event

Implementation notes:

- Keep market IDs deterministic.
- Reject duplicate pairs.
- Reject zero tick size, lot size, and scale values.
- Cap fee bps.

Tests:

- Create one market.
- Duplicate market fails.
- Invalid config fails.

## Phase 2: Vault

Deliverables:

- `swap_vault.move`
- user balance table
- available and reserved balances
- deposit and withdraw entry functions
- internal reserve, release, and settle helpers

Implementation notes:

- Start with one asset standard.
- Prefer Fungible Asset if the target network and test harness support it cleanly.
- If Coin support is needed for faster tests, isolate it behind asset helper functions.

Tests:

- Deposit increases available balance.
- Withdraw decreases available balance.
- Reserved balance cannot be withdrawn.
- Release restores available balance.

Implementation decision: the MVP uses Fungible Asset only. Physical assets are held by an untransferable named vault object; available and reserved user balances are maintained in protocol-owned tables.

## Phase 3: Clearinghouse

Deliverables:

- `swap_clearinghouse.move`
- order metadata type
- callback builder
- validation, maker placement, settlement, cleanup, decrease-size handlers

Implementation notes:

- Use `MarketClearinghouseOrderInfo` as the callback input source.
- Settlement must be idempotent at the order lifecycle level.
- Cleanup must be called once for every accepted order.
- Fee calculation should live in `swap_math`.

Tests:

- Full fill updates taker and maker balances.
- Partial fill leaves correct maker reserve.
- Failed validation rejects order without reserve leak.
- Failed settlement does not produce incorrect balances.

Implemented behavior: maker reserves are tracked per order, bulk callbacks are rejected for the MVP, and settlement returns a typed receipt containing base size, quote size, and taker fee. The router can aggregate these receipts across fills.

## Phase 4: Router

Deliverables:

- `swap_router.move`
- `swap_exact_in`
- exact-out buy with maximum-input enforcement
- `place_limit_order`
- `cancel_order`
- slippage checks

Implementation notes:

- Exact-in swap should map to IOC.
- Market order may use extreme prices; IOC limit order may be safer for explicit slippage.
- Use `max_match_limit` to bound gas.
- Emit swap event only after final output is known.

Tests:

- Exact-in full fill.
- Exact-in partial fill.
- Exact-in no fill.
- Exact-in fails below `min_amount_out`.
- Exact-out buy requires a full fill and stays below `max_amount_in`.
- Exact-out sell is explicitly rejected.
- Cancel maker order releases funds.

Implemented behavior: each registry market has a stored `0x7::Market<OrderMetadata>` with self-trading disabled. Exact-in swaps use IOC limit orders, aggregate typed settlement receipts, enforce `min_amount_out`, and abort on empty fills. Exact-out buys place an IOC bid sized to the exact base target and abort unless fully filled within `max_amount_in`. Exact-out sells remain unsupported because exact net quote output is not generally representable across multi-price fills and fee rounding.

## Phase 5: Events and Indexing

Deliverables:

- event module
- event schema docs
- event verification tests
- sample indexer mapping

Implementation notes:

- Keep event fields stable.
- Use explicit side/status values.
- Include both base and quote quantities.

Tests:

- Swap event fields match actual settlement.
- Order event fields match order lifecycle.
- Fee event fields match fee calculation.

## Phase 6: Maker Operations

Deliverables:

- POST_ONLY and GTC maker entry.
- Optional client order IDs and signer-authorized cancellation.
- Order-level reserve accounting and release.
- Self-trade prevention verification.

Implemented behavior: POST_ONLY and GTC use the framework order types directly. Client-ID cancellation verifies current ownership and existence before delegation. Self-trading is disabled; the framework cancels the user's resting maker and the clearinghouse releases all associated reserve. Bulk quotes and maker rebates remain disabled for the MVP.

## Phase 7: Developer Experience

Deliverables:

- local test guide
- Devnet publish guide and network dependency gate
- example transaction scripts or CLI commands
- frontend integration notes

Exit criteria:

- A new developer can create a market, deposit funds, place maker liquidity, and execute a swap on Devnet.

Current delivery: the PostgreSQL indexer schema, OpenAPI contract, dependency-free quote/depth reference server, deterministic quote tests, Devnet CLI runbook and dependency gate, responsive trading frontend, and Aptos Wallet Adapter Core integration are complete. The frontend supports AIP-62 discovery, connection restore, account and network updates, disconnect, and standard transaction submission. Production release work must track the documented upstream AptosConnect dependency advisory.

## Resolved Design Questions

- MVP supports Fungible Asset only.
- Swaps and maker orders use pre-deposited vault balances.
- Exact-out is deferred until multi-fill budget semantics are specified.
- Maker fees and rebates are zero in the MVP.
- The publisher is the initial admin; each framework market receives a deterministic, untransferable named object address.

Remaining deployment question: choose and fund the publisher address. The automated gate currently confirms Devnet compatibility; Testnet and Mainnet remain blocked by missing `0x7` modules.

## Phase 8: Trading And Liquidity Bot

Deliverables:

- deterministic random test trades using a separate taker account
- bounded multi-level POST_ONLY maker quotes
- cancel/replace lifecycle using client order IDs
- dry-run and Devnet live modes
- simulation, network, deployment, and anchor-price safety gates

Implemented behavior: each cycle reads current best prices, replaces tracked two-sided liquidity, and optionally submits an exact-in buy, exact-in sell, or exact-out buy. Dry-run is the one-cycle default. Live mode requires explicit Devnet confirmation, a compatible published module, separate maker/taker keys, pre-transaction simulation, and persisted active order IDs for restart cleanup.
