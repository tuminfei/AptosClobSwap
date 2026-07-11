import assert from "node:assert/strict";
import test from "node:test";
import { buildCandles, CANDLE_INTERVALS } from "../src/candles.js";

function trade(timestampMs, price, baseAmount, quoteAmount) {
  return {
    timestamp: (BigInt(timestampMs) * 1_000n).toString(),
    price: String(price),
    baseAmount: String(baseAmount),
    quoteAmount: String(quoteAmount),
  };
}

test("aggregates trades into chronological OHLCV candles", () => {
  const interval = CANDLE_INTERVALS["5m"];
  const start = Math.floor(Date.UTC(2026, 6, 10, 9, 0) / interval) * interval;
  const candles = buildCandles([
    trade(start + interval + 10_000, 220, 5, 11),
    trade(start + 20_000, 210, 10, 21),
    trade(start + 10_000, 200, 20, 40),
    trade(start + 30_000, 190, 10, 19),
  ], "5m");

  assert.deepEqual(candles, [
    {
      startTime: String(start),
      endTime: String(start + interval),
      open: "200",
      high: "210",
      low: "190",
      close: "190",
      baseVolume: "40",
      quoteVolume: "80",
      tradeCount: 3,
    },
    {
      startTime: String(start + interval),
      endTime: String(start + interval * 2),
      open: "220",
      high: "220",
      low: "220",
      close: "220",
      baseVolume: "5",
      quoteVolume: "11",
      tradeCount: 1,
    },
  ]);
});

test("limits candles after aggregation", () => {
  const interval = CANDLE_INTERVALS["5m"];
  const candles = buildCandles([
    trade(interval, 100, 1, 1),
    trade(interval * 2, 110, 1, 1),
    trade(interval * 3, 120, 1, 1),
  ], "5m", 2);
  assert.deepEqual(candles.map((candle) => candle.close), ["110", "120"]);
});

test("aggregates one-minute candles", () => {
  const interval = CANDLE_INTERVALS["1m"];
  const candles = buildCandles([
    trade(interval + 5_000, 100, 2, 2),
    trade(interval + 55_000, 120, 3, 3),
    trade(interval * 2 + 5_000, 90, 4, 4),
  ], "1m");

  assert.deepEqual(candles.map((candle) => ({
    startTime: candle.startTime,
    open: candle.open,
    close: candle.close,
    tradeCount: candle.tradeCount,
  })), [
    { startTime: String(interval), open: "100", close: "120", tradeCount: 2 },
    { startTime: String(interval * 2), open: "90", close: "90", tradeCount: 1 },
  ]);
});

test("rejects unsupported intervals", () => {
  assert.throws(() => buildCandles([], "2m"), /Unsupported candle interval/);
});
