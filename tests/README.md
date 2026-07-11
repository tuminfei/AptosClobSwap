# Tests

The test suite grows with each milestone. Market config and vault accounting tests currently live next to their modules so they can exercise package-private accounting helpers directly.

## Minimum Test Groups

- Market config tests.
- Vault accounting tests.
- Clearinghouse callback tests.
- Swap router integration tests.
- Event schema tests.

## Critical Scenarios

- Full fill swap.
- Partial fill swap.
- Empty order book.
- Slippage failure.
- Exact-out full fill, partial-fill rollback, and maximum-input rollback.
- Maker order cancellation.
- Reserve release after cancellation.
- Reserve release after full fill.
- Fee accounting.
- Duplicate client order ID if exposed.
- Self-trade policy.

## Suggested Command

```bash
aptos move test --named-addresses aptos_clob_swap=<your_address>
```

Current baseline contains 24 tests covering market creation and admin authorization, checked math, deposit/withdraw, reserve/release and double-reserve prevention, full and partial settlement, idempotent cleanup, maker price improvement, order-size decrease, exact-in and exact-out IOC execution, exact-out rollback guarantees, order-ID and client-ID cancellation, self-trade prevention, slippage failure, empty-book failure, fail-closed settlement, and event decoding.
