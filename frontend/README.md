# Frontend

The frontend is a standalone React 19, TypeScript, and Vite trading application. TanStack Query owns independently refreshed server state, the Aptos React Wallet Adapter owns extension-wallet state, and the Aptos TypeScript SDK powers the isolated Web Wallet test mode.

## Development

Install and validate the frontend from `aptos-move/aptos-clob-swap`:

```bash
npm ci --prefix frontend
npm --prefix frontend test
npm --prefix frontend run test:pages
npm --prefix frontend run check
npm --prefix frontend run build
```

Use `npm --prefix frontend run test:watch` while developing components. The Vitest and Testing Library suite exercises market selection, dynamic Vault balances and transfers, two-step token/market creation, and open-order cancellation with an in-memory TanStack Query client.

For hot reload, start the configured API on port 3000 first:

```bash
DEPLOYMENT_CONFIG="$(pwd)/.devnet/deployment.json" node offchain/src/server.js
```

Then start Vite and open `http://127.0.0.1:5173`:

```bash
npm --prefix frontend run dev
```

Vite proxies `/v1` and `/health` to `http://127.0.0.1:3000`. The normal Localnet and Devnet scripts build `frontend/dist/` and serve it from the Node service at `http://127.0.0.1:3000`.

## Current Workflows

- Dynamic market discovery and search with precision-aware token formatting.
- Exact-in buy/sell and exact-out buy quotes and IOC submission.
- GTC and POST_ONLY maker orders with collateral previews and precision alignment.
- `My orders` display, optimistic insertion, and direct cancellation.
- Dynamic Trading Vault assets with deposit, withdrawal to the active signer, and available/reserved/total balances.
- Market depth, recent trades, and KLineChart OHLCV candles with independent background updates.
- All-markets Dashboard with 24H/7D/retained-history execution flow, per-market volume, spread, depth, makers, traders, and a cross-market trade tape from `/v1/dashboard`.
- Precision-aware Fungible Asset publication. Optional APT market creation is deliberately split into two wallet confirmations so step 2 can be retried without republishing the token.
- Extension Wallet and isolated browser Web Wallet transaction modes.
- Personal wallet portfolio with APT gas, every discovered market asset, and separate Wallet/Vault available/Vault reserved balances.
- Localnet Faucet actions for APT gas and tBASE/tQUOTE wallet/Vault balances.

## Transaction Modes

**Extension Wallet** sends only the AIP-62 entry-function payload to a compatible wallet. The extension controls transaction construction, gas, simulation/preview, signing, and submission; the DApp cannot request `skipSimulation`.

**Web Wallet** is activated explicitly in Settings and uses the official Aptos TypeScript SDK with its own RPC URL, optional Bearer key, and Ed25519 private key. Simulation transport failures can fall back to a freshly rebuilt transaction with a preset gas ceiling. Move simulation failures do not sign or submit.

Web Wallet credentials are stored unencrypted in this origin's `localStorage`. This mode is for disposable Localnet/Devnet accounts only. Never import a production or valuable private key.

## Main Dependencies

- `react` / `react-dom` 19.2.7
- `@tanstack/react-query` 5.101.2
- `@aptos-labs/wallet-adapter-react` 8.3.3
- `@aptos-labs/ts-sdk` 5.2.1
- `klinecharts` 9.8.12
- `vite` 8.1.4 and TypeScript 7.0.2
- `vitest` 4.1.10, Testing Library, and JSDOM for component interaction tests

The current dependency tree contains moderate advisories through AptosConnect and `uuid`. Review upstream wallet-adapter fixes before production deployment rather than applying npm's incompatible major-version downgrade automatically.
