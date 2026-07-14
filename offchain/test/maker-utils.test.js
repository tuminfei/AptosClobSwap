import assert from "node:assert/strict";
import test from "node:test";
import {
  makerAssetContext,
  makerOrderPreview,
  marketFundingAssets,
} from "../../frontend/maker-utils.mjs";

const market = {
  baseSymbol: "BBB",
  quoteSymbol: "APT",
  baseAsset: "0xbbb",
  quoteAsset: "0xa",
  baseDecimals: 6,
  quoteDecimals: 8,
  priceScale: "1000000",
  tickSize: "1",
};

test("a bid locks quote tokens and receives base tokens", () => {
  const preview = makerOrderPreview(market, "bid", "2.5", "2");
  assert.equal(preview.locked.symbol, "APT");
  assert.equal(preview.received.symbol, "BBB");
  assert.equal(preview.lockedAmount, "500000000");
  assert.equal(preview.receivedAmount, "2000000");
});

test("an ask locks base tokens and receives quote tokens", () => {
  const preview = makerOrderPreview(market, "ask", "2.5", "2");
  assert.equal(preview.locked.symbol, "BBB");
  assert.equal(preview.received.symbol, "APT");
  assert.equal(preview.lockedAmount, "2000000");
  assert.equal(preview.receivedAmount, "500000000");
});

test("bid collateral rounds quote units up like the Move clearinghouse", () => {
  const fractionalMarket = { ...market, baseDecimals: 1, quoteDecimals: 1, priceScale: "2" };
  const preview = makerOrderPreview(fractionalMarket, "bid", "1.5", "0.5");
  assert.equal(preview.lockedAmount, "8");
  assert.equal(preview.receivedAmount, "5");
});

test("maker side context identifies the collateral asset before inputs are valid", () => {
  const context = makerAssetContext(market, "ask");
  assert.equal(context.heading, "BBB → APT");
  assert.equal(context.actionLabel, "Ask BBB");
});

test("funding assets include every market token and deduplicate shared APT", () => {
  const assets = marketFundingAssets([
    { ...market, id: "0", baseSymbol: "TPRB", baseAsset: "0xtprb" },
    { ...market, id: "1", baseSymbol: "BBB", baseAsset: "0xbbb" },
    { ...market, id: "2", baseSymbol: "CCC", baseAsset: "0xccc", quoteAsset: "0x000a" },
  ]);
  assert.deepEqual(assets.map((asset) => asset.symbol), ["TPRB", "APT", "BBB", "CCC"]);
  assert.deepEqual(assets.find((asset) => asset.symbol === "APT").marketIds, ["0", "1", "2"]);
  assert.deepEqual(assets.find((asset) => asset.symbol === "BBB").pairs, ["BBB / APT"]);
});
