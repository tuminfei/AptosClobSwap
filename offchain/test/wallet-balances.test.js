import assert from "node:assert/strict";
import test from "node:test";
import { buildWalletPortfolio, discoverWalletAssets } from "../src/wallet-balances.js";

const markets = [{
  baseAsset: "0x0b",
  baseSymbol: "BTC",
  baseDecimals: 6,
  quoteAsset: "0x000a",
  quoteSymbol: "APT",
  quoteDecimals: 8,
}, {
  baseAsset: "0x0c",
  baseSymbol: "ETH",
  baseDecimals: 8,
  quoteAsset: "0xb",
  quoteSymbol: "BTC",
  quoteDecimals: 6,
}];

test("discovers APT and deduplicates all market assets by canonical address", () => {
  assert.deepEqual(discoverWalletAssets(markets, [
    { asset: "0x000c", symbol: "DUPLICATE", decimals: 2 },
    { asset: "0xd", symbol: "MEME", decimals: 8 },
  ]), [
    { asset: "0xa", symbol: "APT", decimals: 8, gasAsset: true },
    { asset: "0xb", symbol: "BTC", decimals: 6, gasAsset: false },
    { asset: "0xc", symbol: "ETH", decimals: 8, gasAsset: false },
    { asset: "0xd", symbol: "MEME", decimals: 8, gasAsset: false },
  ]);
});

test("builds one personal wallet and Vault balance snapshot", async () => {
  const calls = [];
  const portfolio = await buildWalletPortfolio("0x1", markets, async (asset) => {
    calls.push(asset);
    return { wallet: "10", vaultAvailable: "20", vaultReserved: "30" };
  }, 1_700_000_000_000);

  assert.deepEqual(calls, ["0xa", "0xb", "0xc"]);
  assert.equal(portfolio.generatedAt, "1700000000000");
  assert.equal(portfolio.assets[1].symbol, "BTC");
  assert.equal(portfolio.assets[1].vaultReserved, "30");
});

test("includes pre-graduation Meme assets in the personal portfolio", async () => {
  const portfolio = await buildWalletPortfolio(
    "0x1",
    [],
    async () => ({ wallet: "99", vaultAvailable: "0", vaultReserved: "0" }),
    1,
    [{ asset: "0x000d", symbol: "MEME", decimals: 8 }],
  );

  assert.equal(portfolio.assets[1].asset, "0xd");
  assert.equal(portfolio.assets[1].symbol, "MEME");
  assert.equal(portfolio.assets[1].wallet, "99");
});
