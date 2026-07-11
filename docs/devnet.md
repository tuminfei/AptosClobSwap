# Devnet Deployment Guide

The package depends on `aptos_trading` at `0x5` and `aptos_experimental` at `0x7`. As of 2026-07-10, Devnet exposes the required modules, while Testnet and Mainnet do not expose the required `0x7` modules. Re-run the automated gate immediately before publishing.

## 1. Configure a Profile

From the Aptos Core repository root:

```bash
./target/debug/aptos init --profile aptos-clob-swap-devnet --network devnet
./target/debug/aptos config show-profiles
```

Record the profile account address as `SWAP_ADDRESS`.

```bash
./target/debug/aptos account fund-with-faucet \
  --profile aptos-clob-swap-devnet \
  --account $SWAP_ADDRESS
```

## 2. Verify Dependencies

Run the ABI-presence gate:

```bash
cd aptos-move/aptos-clob-swap/offchain
npm ci
npm run check:network -- --network devnet
```

The command must report `Result: COMPATIBLE`. It verifies the modules and public function names imported by this package and exits with status `1` when a dependency is missing. Stop if it fails. See `network-compatibility.md` for the current public-network matrix.

## 3. Compile and Test

```bash
./target/debug/aptos move compile \
  --package-dir aptos-move/aptos-clob-swap \
  --named-addresses aptos_clob_swap=$SWAP_ADDRESS \
  --skip-fetch-latest-git-deps

./target/debug/aptos move test \
  --package-dir aptos-move/aptos-clob-swap \
  --named-addresses aptos_clob_swap=$SWAP_ADDRESS \
  --skip-fetch-latest-git-deps
```

## 4. Publish

```bash
./target/debug/aptos move publish \
  --package-dir aptos-move/aptos-clob-swap \
  --named-addresses aptos_clob_swap=$SWAP_ADDRESS \
  --profile aptos-clob-swap-devnet \
  --assume-yes
```

All module initializers run during publication. The publisher becomes the initial registry and router admin.

## 5. Create a Market

Replace the metadata object addresses and numeric configuration values. In the MVP, order size is base atomic units and price uses `price_scale` fixed-point units.

```bash
./target/debug/aptos move run \
  --profile aptos-clob-swap-devnet \
  --function-id $SWAP_ADDRESS::swap_market_registry::create_market \
  --args \
    address:$BASE_METADATA \
    address:$QUOTE_METADATA \
    u64:$PRICE_SCALE \
    u64:$SIZE_SCALE \
    u64:$TICK_SIZE \
    u64:$LOT_SIZE \
    u64:$TAKER_FEE_BPS \
  --assume-yes

./target/debug/aptos move run \
  --profile aptos-clob-swap-devnet \
  --function-id $SWAP_ADDRESS::swap_router::initialize_market \
  --args u64:0 \
  --assume-yes
```

## 6. Deposit and Trade

Deposit a Fungible Asset into the protocol vault:

```bash
./target/debug/aptos move run \
  --profile trader \
  --function-id $SWAP_ADDRESS::swap_vault::deposit \
  --args address:$ASSET_METADATA u64:$AMOUNT \
  --assume-yes
```

Place a POST_ONLY maker order:

```bash
./target/debug/aptos move run \
  --profile maker \
  --function-id $SWAP_ADDRESS::swap_router::place_limit_order_with_client_id \
  --args \
    u64:0 \
    u64:$PRICE \
    u64:$BASE_SIZE \
    bool:$IS_BID \
    bool:true \
    string:maker-quote-1 \
    u32:20 \
  --assume-yes
```

Execute an exact-in IOC swap. For buys, `amount_in` is a quote budget including fees; for sells, it is base size.

```bash
./target/debug/aptos move run \
  --profile trader \
  --function-id $SWAP_ADDRESS::swap_router::swap_exact_in \
  --args \
    u64:0 \
    bool:$IS_BUY \
    u64:$AMOUNT_IN \
    u64:$MIN_AMOUNT_OUT \
    u64:$LIMIT_PRICE \
    u32:20 \
  --assume-yes
```

Execute an exact-out buy. `amount_out` is the exact, lot-aligned base amount and `max_amount_in` is the maximum quote spend including fees. The transaction aborts on a partial fill or input-cap violation. Exact-out sells are not supported in the MVP.

```bash
./target/debug/aptos move run \
  --profile trader \
  --function-id $SWAP_ADDRESS::swap_router::swap_exact_out \
  --args \
    u64:0 \
    bool:true \
    u64:$AMOUNT_OUT \
    u64:$MAX_AMOUNT_IN \
    u64:$LIMIT_PRICE \
    u32:20 \
  --assume-yes
```

Cancel by client order ID:

```bash
./target/debug/aptos move run \
  --profile maker \
  --function-id $SWAP_ADDRESS::swap_router::cancel_order_by_client_id \
  --args u64:0 string:maker-quote-1 \
  --assume-yes
```

Withdraw only available, non-reserved balance:

```bash
./target/debug/aptos move run \
  --profile trader \
  --function-id $SWAP_ADDRESS::swap_vault::withdraw \
  --args address:$ASSET_METADATA u64:$AMOUNT \
  --assume-yes
```

## 7. Post-deployment Checks

- Query `market_count`, `market_engine_exists`, `market_engine_address`, `best_bid_price`, and `best_ask_price` through the Aptos view API.
- Confirm `MarketEngineCreated`, `OrderPlaced`, `FeeCollected`, and `SwapExecuted` module events are indexed.
- Verify vault physical balances equal the sum of user available balances, user reserves, and protocol fee balances for each asset.
- Use small funded accounts and conservative `max_match_limit` values during initial testing.
