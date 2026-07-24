# Tests

The test suite grows with each milestone. Market config and vault accounting tests currently live next to their modules so they can exercise package-private accounting helpers directly.

## Minimum Test Groups

- Market config tests.
- Token publication and token/APT market creation tests.
- Vault accounting tests.
- Clearinghouse callback tests.
- Swap router integration tests.
- Event schema tests.
- Frontend component interaction tests for markets, Vault transfers, token launch, and order cancellation.

## Critical Scenarios

- Full fill swap.
- Partial fill swap.
- Empty order book.
- Slippage failure.
- Exact-out full fill, partial-fill rollback, and maximum-input rollback.
- Maker order cancellation.
- Reserve release after cancellation.
- Reserve release after full fill.
- Withdrawal of available funds and rejection of reserved-fund withdrawal.
- Fee accounting.
- Duplicate client order ID handling.
- Self-trade policy.
- Atomic and split token/market creation authorization.

## Suggested Command

```bash
aptos move test --named-addresses aptos_clob_swap=<your_address>
```

Current baseline contains 38 Move test functions covering market creation and admin authorization, token publication/mint authority, atomic and split token/APT creation, checked math, deposit/withdraw, reserve/release and double-reserve prevention, full and partial settlement, idempotent cleanup, maker price improvement, order-size decrease, exact-in and exact-out IOC execution, exact-out rollback guarantees, order-ID and client-ID cancellation, batch placement/cancellation, self-trade prevention, slippage failure, empty-book failure, fail-closed settlement, Localnet Faucet behavior, and event decoding.

Run the frontend component suite once or in watch mode from the package root:

```bash
npm --prefix frontend test
npm --prefix frontend run test:watch
```
