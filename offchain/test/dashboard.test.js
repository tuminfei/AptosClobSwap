import assert from "node:assert/strict";
import test from "node:test";
import { buildDashboard } from "../src/dashboard.js";

const now = 1_700_000_000_000;
const timestamp = (offsetMs) => String((BigInt(now + offsetMs)) * 1_000n);
const market = {
  id: "0",
  baseAsset: "0xb",
  quoteAsset: "0xa",
  baseSymbol: "BTC",
  quoteSymbol: "APT",
  baseDecimals: 2,
  quoteDecimals: 2,
  priceScale: "100",
  sizeScale: "100",
  tickSize: "1",
  lotSize: "1",
  feeBps: "30",
  enabled: true,
};

function fixture() {
  return {
    ledgerVersion: "99",
    markets: {
      0: { ...market, marketId: "0", bids: [{ price: "100", size: "30" }], asks: [{ price: "110", size: "20" }] },
      1: { ...market, id: "1", marketId: "1", bids: [], asks: [] },
    },
    trades: {
      0: [
        { timestamp: timestamp(-1_000), side: "sell", price: "110", baseAmount: "20", quoteAmount: "22", user: "0x2", hash: "0xbb" },
        { timestamp: timestamp(-60_000), side: "buy", price: "100", baseAmount: "10", quoteAmount: "10", user: "0x1", hash: "0xaa" },
        { timestamp: timestamp(-25 * 60 * 60 * 1_000), side: "buy", price: "90", baseAmount: "50", quoteAmount: "45", user: "0x1" },
      ],
      1: [],
    },
    orders: {
      0: [{ owner: "0xa" }, { owner: "0xa" }, { owner: "0xb" }],
      1: [],
    },
  };
}

test("aggregates comparable activity while preserving per-market token volumes", () => {
  const dashboard = buildDashboard(fixture(), [market, { ...market, id: "1", baseSymbol: "ETH" }], "24h", now);

  assert.equal(dashboard.ledgerVersion, "99");
  assert.deepEqual(dashboard.summary, {
    marketCount: 2,
    enabledMarketCount: 2,
    activeMarketCount: 1,
    liquidMarketCount: 1,
    totalTrades: 2,
    buyTrades: 1,
    sellTrades: 1,
    openOrders: 3,
    makerCount: 2,
    traderCount: 2,
  });
  assert.equal(dashboard.markets[0].baseVolume, "30");
  assert.equal(dashboard.markets[0].quoteVolume, "32");
  assert.equal(dashboard.markets[0].retainedTradeCount, 3);
  assert.equal(dashboard.markets[0].changeBps, "1000");
  assert.equal(dashboard.markets[0].spreadBps, "952");
  assert.equal(dashboard.recentTrades[0].hash, "0xbb");
});

test("supports all retained history and rejects unknown windows", () => {
  const dashboard = buildDashboard(fixture(), [market], "all", now);
  assert.equal(dashboard.summary.totalTrades, 3);
  assert.equal(dashboard.markets[0].baseVolume, "80");
  assert.equal(dashboard.windowStart, null);
  assert.throws(() => buildDashboard(fixture(), [market], "30d", now), /24h, 7d, or all/);
});
