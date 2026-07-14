import assert from "node:assert/strict";
import test from "node:test";
import {
  humanizeSwapError,
  swapAssetContext,
  swapFormPreview,
} from "../../frontend/swap-utils.mjs";

const market = {
  baseSymbol: "BBB",
  quoteSymbol: "APT",
  baseAsset: "0xbbb",
  quoteAsset: "0xapt",
  baseDecimals: 6,
  quoteDecimals: 8,
};

test("maps an exact-in buy from quote token to base token", () => {
  const context = swapAssetContext(market, "buy", "exact_in");
  assert.equal(context.input.symbol, "APT");
  assert.equal(context.output.symbol, "BBB");
  assert.equal(context.amountLabel, "Sell amount · APT");
  assert.equal(context.guardLabel, "Minimum received · BBB");
  assert.equal(context.submitLabel, "Buy BBB");
});

test("maps an exact-in sell from base token to quote token", () => {
  const context = swapAssetContext(market, "sell", "exact_in");
  assert.equal(context.input.symbol, "BBB");
  assert.equal(context.output.symbol, "APT");
  assert.equal(context.submitLabel, "Sell BBB");
});

test("uses the output amount and maximum input for exact-out buys", () => {
  const context = swapAssetContext(market, "buy", "exact_out");
  assert.equal(context.amountLabel, "Buy amount · BBB");
  assert.equal(context.guardLabel, "Maximum spent · APT");
  assert.equal(context.inputPreviewSource, "guard");
  assert.equal(context.outputPreviewSource, "amount");
});

test("shows the minimum receive while an exact-in live quote is unavailable", () => {
  const context = swapAssetContext(market, "sell", "exact_in");
  const preview = swapFormPreview(context, "exact_in", "20000000009", "10");
  assert.equal(preview.inputValue, "20000000009");
  assert.equal(preview.outputValue, "10");
  assert.equal(preview.outputCaption, "Minimum receive");
  assert.equal(preview.outputSymbol, "APT");
});

test("shows the target output and maximum spend before an exact-out quote", () => {
  const context = swapAssetContext(market, "buy", "exact_out");
  const preview = swapFormPreview(context, "exact_out", "10", "23");
  assert.equal(preview.inputValue, "23");
  assert.equal(preview.outputValue, "10");
  assert.equal(preview.outputCaption, "Exact receive target");
});

test("explains that ENO_FILL swaps must use executable liquidity", () => {
  assert.equal(
    humanizeSwapError("Move abort in 0xcafe::swap_router: ENO_FILL(0x5)"),
    "No executable liquidity at this limit price. Swap is immediate-or-cancel; use Maker to place a resting order.",
  );
});
