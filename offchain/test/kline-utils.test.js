import assert from "node:assert/strict";
import test from "node:test";
import { marketChartPrecision, toKLineData } from "../../frontend/kline-utils.mjs";

const market = {
  baseDecimals: 6,
  quoteDecimals: 8,
  priceScale: "1000000",
  tickSize: "10000",
};

test("maps chain candles to KLineChart display units", () => {
  assert.deepEqual(toKLineData([{
    startTime: "60000",
    open: "125000000",
    high: "130000000",
    low: "120000000",
    close: "127000000",
    baseVolume: "2500000",
    quoteVolume: "317500000",
    tradeCount: 3,
  }], market), [{
    timestamp: 60000,
    open: 1.25,
    high: 1.3,
    low: 1.2,
    close: 1.27,
    volume: 2.5,
    turnover: 3.175,
    tradeCount: 3,
  }]);
});

test("derives chart precision from the market tick", () => {
  assert.deepEqual(marketChartPrecision(market), { price: 4, volume: 6 });
});
