# Frontend

The frontend is a framework-free operational interface served by the off-chain Node service. It uses the official Aptos Wallet Adapter Core without introducing React.

```bash
cd aptos-move/aptos-clob-swap/offchain
npm ci
npm start
```

Open `http://127.0.0.1:3000/`.

Available workflows:

- Exact-in buy and sell quotes against live depth snapshots.
- Atomic exact-out buys with full-fill and maximum-input enforcement.
- IOC swap transaction submission.
- POST_ONLY or GTC maker orders with client order IDs.
- Cancellation by client order ID.
- Responsive order-book depth.
- On-chain market Open/Paused status with trading controls that fail closed when paused.
- Average and worst execution prices in quote previews.
- Live OHLC price, closing-trade fluctuation curve, and base-volume chart with 1-minute, 5-minute, 10-minute, 30-minute, hourly, and daily intervals.
- AIP-62 wallet discovery, selection, connection restore, account/network updates, and disconnect.

Use Settings to configure the published module address, quote API origin, and wallet network. Changing the network reloads the adapter so AptosConnect and extension wallets receive the new configuration.

The browser bundle is generated in `frontend/dist/` by `npm run build:frontend`; both `npm start` and `npm test` build it automatically. The integration pins `@aptos-labs/wallet-adapter-core` 8.5.1 and its compatible `@aptos-labs/ts-sdk` 5.2.1 peer.

`npm audit` currently reports a moderate `uuid` advisory through the adapter's AptosConnect transport. The affected namespace UUID buffer APIs are not called by this application, but the upstream dependency should be updated before a production release. Do not use the suggested Wallet Adapter downgrade without a compatibility review.
