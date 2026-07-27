# Event and Indexer Contract

All protocol-level events are module events defined in `swap_events.move`. Their fully qualified type address depends on the published `aptos_clob_swap` address.

Framework order-book events from `0x7::aptos_experimental` remain available for price-time and fill-level reconstruction. The events below provide the stable product-facing contract.

The Meme V2 integration adapter additionally defines the following
administrative and integration events in `meme_market_adapter.move`. They do
not represent a user trade or settlement.

## IntegratorAuthorizationChanged

Emitted whenever the CLOB administrator authorizes or revokes an external
launch-package controller signer.

| Field | Type | Meaning |
| --- | --- | --- |
| `integrator` | `address` | Controller signer address being changed. |
| `enabled` | `bool` | `true` when new integrated market creation is allowed. |
| `admin` | `address` | CLOB administrator that submitted the change. |

Revocation blocks new integrated market creation but does not pause existing
markets or block cancellation and withdrawal.

## IntegratedMarketCreated

Emitted after an authorized integrator atomically creates both the registry
market and its Market Engine.

| Field | Type | Meaning |
| --- | --- | --- |
| `integrator` | `address` | Authorized controller signer. |
| `market_creator` | `address` | Signer used to own the deterministic framework market object. |
| `market_id` | `u64` | Newly created CLOB market identifier. |
| `base_asset` | `address` | Meme/base FA Metadata Object address. |
| `quote_asset` | `address` | APT FA Metadata Object address. |

## MarketEngineCreated

Emitted once when the router creates the order-book engine for a registry market.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `market_address` | `address` | Named object address used by the framework market. |

## MarketStatusChanged

Emitted by `swap_market_registry` when the administrator pauses or resumes a market. Pausing blocks new orders and swaps while leaving cancellation and withdrawal paths available.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `enabled` | `bool` | `true` when new trading is allowed. |
| `admin` | `address` | Administrator that changed the status. |

## TokenPublished

Emitted by `token_factory::create_token`, `create_token_and_apt_market`, and the backward-compatible `publish_token` entry with the factory token ID, metadata address, creator, display metadata, decimals, initial supply, and optional APT market ID.

## TokenMinted

Emitted when the original token creator mints additional supply to a recipient. Mint authority is stored under the token metadata object and checked against the publishing account.

## OrderPlaced

Emitted for user-facing limit-order submissions.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `order_id` | `u128` | `0x5::aptos_trading` order identifier. |
| `owner` | `address` | Order owner. |
| `is_bid` | `bool` | `true` for buy, `false` for sell. |
| `price` | `u64` | Fixed-point limit price. |
| `original_size` | `u64` | Requested base size. |
| `remaining_size` | `u64` | Size resting after immediate matching. |
| `time_in_force` | `u8` | `0` = GTC, `1` = POST_ONLY. |
| `client_order_id` | `Option<String>` | Optional maker-supplied identifier, limited by the framework. |
| `cancelled` | `bool` | Whether placement returned a cancellation reason. |

## OrderCancelled

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `order_id` | `u128` | Cancelled order identifier. |
| `owner` | `address` | Authorized cancelling owner. |

## OrderCancelledByClientId

Emitted after a signer-authorized cancellation by client order ID. The router verifies that the order already exists before invoking the framework API, so this path does not create a pre-cancellation record.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `client_order_id` | `String` | Maker-supplied order identifier. |
| `owner` | `address` | Authorized cancelling owner. |

## SwapExecuted

One event is emitted after all IOC fills pass the final output check.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `order_id` | `u128` | IOC order identifier. |
| `user` | `address` | Swap user. |
| `is_buy` | `bool` | `true` for quote-to-base, `false` for base-to-quote. |
| `is_exact_out` | `bool` | `true` when the transaction requested an exact base output. |
| `amount_in_requested` | `u64` | Exact-in budget/sell size, or the exact-out maximum input cap. |
| `amount_in_used` | `u64` | Input consumed by successful fills. |
| `amount_out` | `u64` | Net output after fees. |
| `fee_amount` | `u64` | Total quote-denominated taker fee. |
| `fill_count` | `u64` | Number of successful settlement receipts. |

## FeeCollected

Emitted once per fill when the calculated fee is non-zero.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `taker` | `address` | Taker account. |
| `maker` | `address` | Maker account. |
| `asset` | `address` | Quote asset metadata object address. |
| `amount` | `u64` | Fee credited to the protocol vault balance. |
| `base_amount` | `u64` | Settled base size. |
| `quote_amount` | `u64` | Gross quote amount. |

## SettlementFailed

Emitted when the clearinghouse returns a zero-size, stop-matching result without aborting the transaction.

| Field | Type | Meaning |
| --- | --- | --- |
| `market_id` | `u64` | Protocol market identifier. |
| `taker` | `address` | Taker account. |
| `maker` | `address` | Maker account. |
| `cancel_maker` | `bool` | Whether the maker should be cancelled. |
| `reason_code` | `u8` | Stable failure reason listed below. |

Reason codes:

| Code | Meaning |
| --- | --- |
| `1` | Invalid matched-order relationship. |
| `2` | Maker reserve not found. |
| `3` | Maker reserve does not match the order or fill. |
| `4` | Quote amount rounded to zero. |
| `5` | Taker has insufficient quote balance. |
| `6` | Taker has insufficient base balance. |

## Indexer Guidance

- Use `(transaction_version, event_index)` as the immutable event primary key.
- Use `(market_id, order_id)` for order and swap joins.
- Aggregate `FeeCollected` by quote asset; fees are always quote-denominated in the MVP.
- Treat framework fill events as the source for individual price levels and `SwapExecuted` as the source for final user-visible totals.
- Exact-out is limited to buys in the MVP. Exact-out sell requests abort because arbitrary net quote targets are not always representable after multi-level pricing, fees, and integer rounding.
- Failed transactions emit no committed events. A slippage or empty-fill abort therefore rolls back matching, settlement, and protocol events together.
- Event fields are append-only for compatible upgrades. Renaming, removing, or changing field types requires a new event struct.
