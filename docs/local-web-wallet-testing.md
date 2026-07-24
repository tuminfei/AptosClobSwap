# Local Web Wallet Testing

The Localnet suite validates the isolated browser Web Wallet at two levels:

- Real Aptos SDK transactions signed by deterministic disposable accounts on chain ID `164`.
- React page interactions run with Vitest, Testing Library, JSDOM, and an in-memory Query client.

No browser extension or production private key is used.

## Complete suite

From `aptos-move/aptos-clob-swap`:

```bash
./scripts/test-local-web-wallet.sh
```

The script uses the existing `local-dev.sh` environment when it is healthy. If
the application is not running, it starts Localnet, deploys the package, starts
the API/frontend and Bot, and stops that test-owned environment when finished.

Use a fresh chain or retain an environment started by the test with:

```bash
LOCAL_E2E_FRESH=1 ./scripts/test-local-web-wallet.sh
LOCAL_E2E_KEEP_RUNNING=1 ./scripts/test-local-web-wallet.sh
```

Run only one layer:

```bash
npm --prefix offchain run test:local:web-wallet
./scripts/test-local-pages.sh
```

`LOCAL_E2E_SKIP_CHAIN=1` and `LOCAL_E2E_SKIP_PAGES=1` are also available for
the combined script.

## On-chain coverage

The real Web Wallet runner uses test-only seeds `641` and `642`, which are
separate from the deployer and Bot. It verifies:

1. Application health, deployment address, RPC chain ID, and signer isolation.
2. APT funding through `/v1/faucet/apt` and `test_faucet::claim` for trading assets.
3. Vault deposit, withdrawal, available balance, and reserved balance accounting.
4. POST_ONLY maker placement and cancellation by client order ID.
5. Exact-in buy, exact-in sell, and exact-out buy settlement against Bot liquidity.
6. Rejection of unsupported exact-out sells before signing/submission.
7. Token-only creation, minting, later APT market creation, and atomic token/market creation.
8. Market, status, depth, trade, candle, open-order, and Vault read APIs.

The runner never prints a private key. Every generated token name and client
order ID includes a run suffix, so the suite can be repeated on a retained
Localnet.

## Page coverage

`test-local-pages.sh` runs page interaction tests, TypeScript checking, and the
production Vite build. The interaction suite covers:

- Activating and persisting a verified Localnet Web Wallet in Settings.
- Routing transactions through the Web Wallet without invoking an extension.
- Claiming Localnet APT and tBASE/tQUOTE from the Faucet dialog.
- Vault deposit and maximum available withdrawal.
- Exact-in buy/sell and exact-out buy form construction and submission.
- Maker collateral preview, POST_ONLY placement, open-order display, and cancellation.
- Token-only publication and retryable second-step APT market creation.
- Market list filtering and selection.

## Manual activation

Start the application and open `http://127.0.0.1:3000`, then open **Settings**:

1. Select `Local` as the wallet network.
2. Enable **Activate Web Wallet**.
3. Set the RPC URL to `http://127.0.0.1:8080/v1`.
4. Leave the RPC API key empty.
5. Enter a disposable Ed25519 private key and save.

For manual testing only, the E2E trader uses deterministic seed `641`. Generate
the same obviously insecure key locally with:

```bash
printf 'ed25519-priv-0x%064x\n' 641
```

After the reload, the wallet button reads **Web Wallet**. Open **Faucet**, claim
APT first, then claim tBASE/tQUOTE. The account can then manage Vault funds,
submit Swap and Maker transactions, cancel orders, and launch tokens.

The key is stored unencrypted in browser `localStorage`. Never use this mode or
these deterministic keys for Testnet, Mainnet, or assets with value.
