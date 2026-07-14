# Move Sources

Implemented modules:

- `swap_market_registry.move`
- `token_factory.move`
- `swap_vault.move`
- `swap_math.move`
- `swap_clearinghouse.move`
- `swap_router.move`
- `swap_events.move`
- `test_faucet.move` (used by Localnet automation)

The MVP Move module set is complete. It currently includes dynamic market registration, precision-aware FA publication, Vault deposit/withdraw/reserve accounting, exact-in and exact-out-buy IOC execution, GTC/POST_ONLY maker orders, cancellation, settlement callbacks, and stable product events.

Remaining work is production hardening rather than missing module scaffolding: independent Move review, broader adversarial and gas testing, operational controls, and persistent indexer integration.
