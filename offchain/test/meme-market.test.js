import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMemeCandles,
  buildMemeMarketStats,
  curveSpotPriceOctas,
} from "../src/meme-market.js";

const launch = {
  launchId: "7",
  decimals: 8,
  fixedSupply: "100000000000",
  curveTokenReserve: "75000000000",
  realAptReserve: "250000000",
  virtualAptReserve: "50000000",
};

function trade({
  timestampMs,
  side,
  amountIn,
  amountOut,
  trader,
  version,
}) {
  return {
    timestamp: (BigInt(timestampMs) * 1_000n).toString(),
    side,
    amountIn: String(amountIn),
    amountOut: String(amountOut),
    trader,
    version: String(version),
  };
}

test("derives exact curve and execution prices in octas per token", () => {
  assert.equal(curveSpotPriceOctas(launch), 400000n);

  const candles = buildMemeCandles([
    trade({
      timestampMs: 120_000,
      side: "sell",
      amountIn: 5_000_000_000,
      amountOut: 60_000_000,
      trader: "0xb",
      version: 2,
    }),
    trade({
      timestampMs: 60_000,
      side: "buy",
      amountIn: 100_000_000,
      amountOut: 10_000_000_000,
      trader: "0xa",
      version: 1,
    }),
  ], 8, "5m");

  assert.deepEqual(candles, [{
    startTime: "0",
    endTime: "300000",
    open: "1000000",
    high: "1200000",
    low: "1000000",
    close: "1200000",
    baseVolume: "15000000000",
    quoteVolume: "160000000",
    tradeCount: 2,
  }]);
});

test("builds rolling market information without inventing unavailable metrics", () => {
  const now = Date.UTC(2026, 6, 28, 12, 0);
  const rows = [
    trade({
      timestampMs: now - 2 * 60 * 60 * 1_000,
      side: "buy",
      amountIn: 100_000_000,
      amountOut: 10_000_000_000,
      trader: "0xa",
      version: 1,
    }),
    trade({
      timestampMs: now - 30 * 60 * 1_000,
      side: "sell",
      amountIn: 5_000_000_000,
      amountOut: 60_000_000,
      trader: "0xb",
      version: 2,
    }),
  ];

  const stats = buildMemeMarketStats(launch, rows, now);

  assert.equal(stats.currentPriceOctas, "1200000");
  assert.equal(stats.priceSource, "last_trade");
  assert.equal(stats.fullyDilutedValueOctas, "1200000000");
  assert.equal(stats.circulatingSupply, "25000000000");
  assert.equal(stats.soldBps, "2500");
  assert.equal(stats.periods["24h"].changeBps, "2000");
  assert.equal(stats.periods["24h"].aptVolume, "160000000");
  assert.equal(stats.periods["24h"].tradeCount, 2);
  assert.equal(stats.periods["24h"].traderCount, 2);
  assert.equal(stats.periods["1h"].buyCount, 0);
  assert.equal(stats.periods["1h"].sellCount, 1);
  assert.equal(stats.allTime.tradeCount, 2);
});
