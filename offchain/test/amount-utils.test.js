import assert from "node:assert/strict";
import test from "node:test";
import {
  alignDecimalInput,
  formatMarketPrice,
  formatUnits,
  parseMarketPrice,
  parseUnits,
} from "../../frontend/amount-utils.mjs";

test("converts token amounts without floating point loss", () => {
  assert.equal(parseUnits("1.000001", 6), "1000001");
  assert.equal(formatUnits("1000001", 6), "1.000001");
  assert.throws(() => parseUnits("0.0000001", 6), /at most 6/);
  assert.throws(() => parseUnits("18446744073709551616", 0), /u64/);
});

test("converts and validates market price precision", () => {
  const market = {
    baseDecimals: 6,
    quoteDecimals: 8,
    priceScale: "1000000",
    tickSize: "10000",
  };
  assert.equal(parseMarketPrice("1.25", market), "125000000");
  assert.equal(formatMarketPrice("125000000", market), "1.25");
  assert.throws(() => parseMarketPrice("1.25001", market), /multiple/);
});

test("aligns an amount down to the market lot", () => {
  assert.equal(alignDecimalInput("1.234567", 6, "1000"), "1.234");
});
