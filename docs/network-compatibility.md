# Network Compatibility

Last checked: 2026-07-13

The package imports Aptos Trading from `0x5` and Aptos Experimental market modules from `0x7`. Deployment must stop unless every required module and public function is present.

| Network | Chain ID | `0x5::order_book_types` | Required `0x7` modules | Result |
| --- | ---: | --- | --- | --- |
| Devnet | 241 | Present | Present | Compatible |
| Testnet | 2 | Present | Missing | Incompatible |
| Mainnet | 1 | Present | Missing | Incompatible |

The required `0x7` modules are `market_clearinghouse_order_info`, `market_types`, `order_operations`, and `order_placement`. This is an ABI-presence gate, not a substitute for compiling, testing, and reviewing the exact deployed bytecode.

Run the check again immediately before deployment because public network packages can change:

```bash
cd aptos-move/aptos-clob-swap/offchain
npm ci
npm run check:network -- --network devnet
```

Run the guarded Devnet deployment check without creating a profile or submitting a transaction:

```bash
cd aptos-move/aptos-clob-swap
./scripts/devnet-deploy.sh --check-only
```

An incompatible result exits with status `1`, making the command suitable for CI and release scripts. Use `--url <rest-v1-url>` for a custom network and `--json` for machine-readable output.
