import test from "node:test";
import assert from "node:assert/strict";
import { buildDepth, quoteExactIn, quoteExactOut, QuoteError } from "../src/quote.js";

const market = {
  marketId: "0",
  priceScale: "100",
  lotSize: "1",
  feeBps: "1000",
  bids: [
    { price: "200", size: "100" },
    { price: "190", size: "100" },
  ],
  asks: [
    { price: "200", size: "100" },
    { price: "210", size: "100" },
  ],
};

test("quotes an exact-in buy including fee", () => {
  const quote = quoteExactIn(market, { side: "buy", amountIn: "220", limitPrice: "200" });
  assert.equal(quote.amountInUsed, "220");
  assert.equal(quote.amountOut, "100");
  assert.equal(quote.feeAmount, "20");
  assert.equal(quote.fillCount, 1);
});

test("quotes a partial exact-in sell", () => {
  const quote = quoteExactIn(market, { side: "sell", amountIn: "150", limitPrice: "200" });
  assert.equal(quote.amountInUsed, "100");
  assert.equal(quote.amountInUnused, "50");
  assert.equal(quote.amountOut, "180");
});

test("does not expand buy size when execution beats the limit", () => {
  const betterBook = {
    ...market,
    asks: [
      { price: "100", size: "100" },
      { price: "200", size: "100" },
    ],
  };
  const quote = quoteExactIn(betterBook, { side: "buy", amountIn: "220", limitPrice: "200" });
  assert.equal(quote.amountInUsed, "110");
  assert.equal(quote.amountInUnused, "110");
  assert.equal(quote.amountOut, "100");
});

test("respects the limit price", () => {
  assert.throws(
    () => quoteExactIn(market, { side: "buy", amountIn: "220", limitPrice: "199" }),
    (error) => error instanceof QuoteError && error.code === "NO_LIQUIDITY",
  );
});

test("returns sorted depth", () => {
  const depth = buildDepth({ ...market, bids: [...market.bids].reverse() }, 1);
  assert.deepEqual(depth.bids, [{ price: "200", size: "100" }]);
  assert.deepEqual(depth.asks, [{ price: "200", size: "100" }]);
});

test("quotes an exact-out buy including fee", () => {
  const quote = quoteExactOut(market, {
    side: "buy",
    amountOut: "100",
    maxAmountIn: "220",
    limitPrice: "200",
  });
  assert.equal(quote.mode, "exact_out");
  assert.equal(quote.amountOut, "100");
  assert.equal(quote.amountInUsed, "220");
  assert.equal(quote.feeAmount, "20");
});

test("rejects an exact-out quote without a full fill", () => {
  assert.throws(
    () => quoteExactOut(market, {
      side: "buy",
      amountOut: "150",
      maxAmountIn: "330",
      limitPrice: "200",
    }),
    (error) => error instanceof QuoteError && error.code === "INSUFFICIENT_LIQUIDITY",
  );
});

test("rejects an exact-out quote above the input cap", () => {
  assert.throws(
    () => quoteExactOut(market, {
      side: "buy",
      amountOut: "100",
      maxAmountIn: "219",
      limitPrice: "200",
    }),
    (error) => error instanceof QuoteError && error.code === "MAX_AMOUNT_IN",
  );
});

test("rejects exact-out sells", () => {
  assert.throws(
    () => quoteExactOut(market, {
      side: "sell",
      amountOut: "100",
      maxAmountIn: "100",
      limitPrice: "200",
    }),
    (error) => error instanceof QuoteError && error.code === "UNSUPPORTED_EXACT_OUT_SIDE",
  );
});
