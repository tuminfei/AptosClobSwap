# Security Review

Review date: 2026-07-10

Scope: the Move modules in `sources/`. This is an engineering review for the MVP, not an independent production audit.

## Resolved Finding

### Clearinghouse callbacks were externally callable

The clearinghouse handlers accepted order metadata containing account addresses. When these handlers were `public`, a package outside Aptos CLOB Swap could bypass the router and attempt to invoke reserve or settlement logic with crafted order information.

The callback factory and shared receipt helpers are now `public(package)`. Validation, maker reservation, settlement, cleanup, and size-decrease handlers are module-private. The router remains the only package module that can obtain the callback set, while vault mutation helpers were already `public(package)`.

## Invariants And Evidence

| Invariant | Enforcement | Test evidence |
| --- | --- | --- |
| Arithmetic aborts instead of wrapping | Move integer operations are checked; quote products use `u128` and narrow through `checked_u128_to_u64` | `swap_math::test_quote_overflow_fails` |
| Slippage is checked against actual fills | `swap_router` aggregates settlement receipts before checking `min_amount_out` and emitting `SwapExecuted` | `swap_router::test_min_amount_out_failure` |
| Cleanup releases each reserve at most once | Maker reserves are removed before release; a missing reserve is a no-op | `swap_clearinghouse::test_partial_fill_price_improvement_and_cleanup` |
| Maker funds cannot be reserved twice | Reservation debits only `available`; settlement spends only `reserved` | `swap_vault::test_available_balance_cannot_be_reserved_twice` |
| Withdrawals cannot spend reserved funds | `withdraw` calls `debit_available` | `swap_vault::test_reserved_balance_cannot_be_withdrawn` |
| Failed settlement does not move balances | Failure paths return settled size zero before vault mutation | `swap_clearinghouse::test_missing_maker_reserve_stops_without_mutation` |
| Success events follow successful state changes | Fee events follow transfers; swap events follow fill, slippage, and input-budget checks; Move aborts roll back state and events atomically | `swap_router::test_exact_in_buy_and_cancel`, `swap_events::test_event_schemas_decode` |
| Admin operations require the publisher address | Registry and router store the publisher address and compare every admin signer before mutation | `swap_market_registry::test_non_admin_cannot_create_market`, `swap_router::test_non_admin_cannot_initialize_market` |
| Vault signing authority is not externally exposed | `ExtendRef` is stored in private `VaultState`; only `withdraw` generates the vault signer after debiting the caller's available balance | `swap_vault::test_deposit_withdraw_and_reserve` |
| Emergency pause preserves user exits | Admin pause blocks new maker orders and swaps; cancellation and vault withdrawal remain callable | `swap_router::test_paused_market_rejects_new_orders`, `swap_router::test_paused_market_allows_cancellation` |

## Production Follow-ups

- Obtain an independent Move security audit before mainnet deployment.
- Add invariant/property testing across multi-fill and multi-user order sequences.
- Re-run this review whenever the Aptos Trading or Aptos Experimental callback contracts change.
- Confirm deployed bytecode uses the reviewed source and named-address configuration.
