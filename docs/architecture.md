# Architecture

## Product Model

Aptos CLOB Swap presents a simple swap interface backed by a central limit order book.

The user-facing abstraction is:

```text
asset_in + amount_in + min_amount_out -> asset_out
```

The execution abstraction is:

```text
swap intent -> IOC taker order -> order-book fills -> clearinghouse settlement
```

This split lets the product offer familiar swap ergonomics while reusing Aptos trading primitives for order priority, matching, and fill accounting.

## Dependency Roles

### `0x5::aptos_trading`

The `AptosTrading` package provides generic trading primitives:

- `OrderId`
- `TimeInForce`
- `TriggerCondition`
- `SingleOrderRequest`
- `OrderMatch`
- `OrderMatchDetails`

Important `TimeInForce` values:

- `GTC`: maker or limit order remains open until filled or cancelled.
- `POST_ONLY`: maker order must not immediately match.
- `IOC`: taker order matches immediately and cancels the unfilled remainder.

### `0x7::aptos_experimental`

The experimental trading market layer provides a reference market wrapper around the order book:

- `Market<M>`
- `MarketClearinghouseCallbacks<M, R>`
- `place_limit_order`
- `place_market_order`
- order events and cancellation reasons

The project should use this layer for the first implementation unless compatibility or deployment constraints require wrapping `0x5` primitives directly.

## Module Boundaries

### `swap_market_registry`

Owns market creation and immutable pair configuration.

Responsibilities:

- Create markets.
- Validate pair parameters.
- Map `MarketId` to config.
- Expose config reads.

Non-responsibilities:

- User balances.
- Settlement.
- Matching.

### `swap_vault`

Owns all user and maker balances controlled by the protocol.

Responsibilities:

- Deposit assets.
- Withdraw available assets.
- Reserve maker funds.
- Release unused reserves.
- Settle asset transfers after fills.

Non-responsibilities:

- Order matching.
- Price discovery.
- Market config ownership.

### `swap_clearinghouse`

Connects order-book lifecycle callbacks to vault accounting.

Responsibilities:

- Validate orders before placement.
- Reserve maker funds.
- Settle taker/maker fills.
- Charge fees.
- Cleanup order reserves exactly once.

Non-responsibilities:

- User-facing swap API.
- Frontend quote simulation.

### `swap_router`

Owns user-facing entry functions.

Responsibilities:

- Convert swap intent into market order or IOC limit order.
- Enforce slippage constraints.
- Enforce max match limits.
- Expose limit order and cancellation functions.

Non-responsibilities:

- Direct balance mutation except through vault and clearinghouse.

### `swap_math`

Owns deterministic calculations.

Responsibilities:

- Price to quote amount.
- Quote amount to base amount.
- Fee calculation.
- Slippage limit calculation.
- Tick and lot validation.

### `swap_events`

Owns protocol-level event schemas.

Responsibilities:

- Emit swap-level events.
- Emit protocol fee events.
- Emit settlement failure events.
- Keep indexer-facing event shapes stable.

## Execution Flows

### Exact-in Swap

1. User calls `swap_router::swap_exact_in`.
2. Router loads market config.
3. The caller supplies a slippage-bound limit price.
4. Router calls `order_placement::place_limit_order` with IOC.
5. Market matches against resting maker orders.
6. Market calls clearinghouse `settle_trade` for each fill.
7. Clearinghouse transfers assets in the vault and records fees.
8. Router checks actual output is at least `min_amount_out`.
9. Router emits `SwapExecuted`.

For sells, `amount_in` is the requested base size. For buys, `amount_in` is a quote budget including taker fees; the router derives a conservative base size at the limit price and rounds it down to the configured lot size. Partial IOC fills spend only the actual settled input and leave the remainder available in the vault.

### Exact-out Buy

1. User calls `swap_router::swap_exact_out` with an exact base output and maximum quote input.
2. Router rejects sell direction and validates tick/lot alignment.
3. Router places an IOC bid whose base size equals the requested output.
4. Clearinghouse settles each fill and returns typed receipts.
5. Router requires actual base output to equal the requested output.
6. Router requires actual quote input, including fees, not to exceed `max_amount_in`.
7. Router emits `SwapExecuted` with `is_exact_out = true`.

Any partial fill or input-cap violation aborts the transaction, atomically rolling back order-book changes, vault transfers, and events. Exact-out sells are rejected in the MVP because arbitrary net quote targets are not always representable across multiple prices after fee and integer rounding.

### Maker Limit Order

1. Maker deposits base or quote asset into the vault.
2. Maker calls `swap_router::place_limit_order`.
3. Router validates pair, side, price, and size.
4. Router uses POST_ONLY or GTC.
5. Market calls clearinghouse `validate_order_placement`.
6. Clearinghouse verifies sufficient available balance.
7. Market calls `place_maker_order`.
8. Clearinghouse reserves required funds.
9. Market opens the order.

Makers can optionally attach a framework client order ID and later cancel by that ID. The router checks that the order exists for the signing account before calling the framework cancellation API. Self-trading is disabled at market construction; when an incoming order encounters its owner's resting maker order, the framework cancels that maker and the clearinghouse releases its reserve.

### Cancel Order

1. Maker calls `swap_router::cancel_order`.
2. Router delegates to market order operations.
3. Market removes order from the book.
4. Market calls clearinghouse cleanup.
5. Clearinghouse releases remaining reserve.
6. Router emits cancellation event if needed.

## Accounting Model

The MVP should use a pre-funded vault model:

- Users deposit assets before swaps.
- Makers deposit assets before placing orders.
- Available balance can be withdrawn.
- Reserved balance backs open maker orders.
- Settlement only moves balances inside the vault.

This reduces complexity in callback execution and avoids direct transfer edge cases inside every fill.

The MVP supports the Aptos Fungible Asset standard. A named, untransferable protocol object owns the physical primary stores, while a table keyed by user and metadata object tracks available and reserved balances. Coin support will be added behind a separate adapter only if required.

The clearinghouse also keeps an order-level maker reserve record. Ask orders reserve base units; bid orders reserve quote units at their limit price. After a bid fills at a better price, the surplus is released immediately, and cancellation or size reduction releases the exact remaining order reserve.

## Price and Size Model

Each market defines:

- `base_asset`
- `quote_asset`
- `price_scale`
- `size_scale`
- `tick_size`
- `lot_size`

Example:

```text
base_asset = APT
quote_asset = USDC
price = quote units per 1 base unit
size = base units
```

All conversions must be deterministic and checked.

## Fees

MVP fee model:

- Buy takers pay the quote amount plus a quote-denominated fee.
- Sell takers receive the quote amount minus the fee.
- Maker fee starts at zero.
- Fee bps stored per market.

Fees are rounded down per fill and credited to the protocol balance at `aptos_clob_swap`. Quote conversion rounds down for settlement and rounds up when calculating bid reserves.

Open question: whether maker rebates are needed in the first public release.

## Indexer Contract

The canonical field-level contract is documented in `docs/events.md`.

The indexer should be able to reconstruct:

- Markets.
- Open orders.
- Order fills.
- User swaps.
- Protocol fees.
- Candles and recent trades.

Events should include:

- `market_id`
- `order_id`
- `user`
- `side`
- `price`
- `base_size`
- `quote_size`
- `fee_amount`
- `status`

## Security Notes

The highest-risk areas are:

- Settlement.
- Reserve release.
- Fee calculation.
- Slippage enforcement.
- Partial-fill accounting.

Every one of these areas needs direct unit tests and negative tests before public-network deployment.
