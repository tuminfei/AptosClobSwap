# Move Sources

Implemented modules:

- `swap_market_registry.move`
- `token_factory.move`
- `swap_vault.move`
- `swap_math.move`
- `swap_clearinghouse.move`
- `swap_router.move`
- `swap_events.move`
- `meme_market_adapter.move`
- `test_faucet.move` (used by Localnet automation)
- `aptos_meme_launch_v2/` (logically isolated Meme Launch V2 modules)

All modules are compiled and published as the single `AptosClobSwap` Move
package. `aptos_clob_swap` and `aptos_meme_launch_v2` are bound to the same
package address, while the separate module namespaces and source directories
keep their ownership boundaries explicit.

The MVP Move module set is complete. It currently includes dynamic market registration, precision-aware FA publication, Vault deposit/withdraw/reserve accounting, exact-in and exact-out-buy IOC execution, GTC/POST_ONLY maker orders, cancellation, settlement callbacks, and stable product events.

Remaining work is production hardening rather than missing module scaffolding: independent Move review, broader adversarial and gas testing, operational controls, and persistent indexer integration.
