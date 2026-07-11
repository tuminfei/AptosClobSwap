import assert from "node:assert/strict";
import test from "node:test";
import { buildLiquidityPlan, chooseTestTrade, createSeededRandom } from "../bot/strategy.js";

const config = {
  anchorPrice: 200n,
  priceScale: 100n,
  tickSize: 5n,
  lotSize: 10n,
  orderSize: 100n,
  tradeSize: 10n,
  feeBps: 1_000n,
  spreadBps: 100n,
  maxPriceDeviationBps: 2_000n,
  levels: 2,
  marketId: 0n,
  maxMatchLimit: 20,
};

test("builds bounded, tick-aligned, non-crossing two-sided liquidity", () => {
  const plan = buildLiquidityPlan(config, { bestBid: "190", bestAsk: "210" }, 1, "test");
  assert.equal(plan.orders.length, 4);
  const bids = plan.orders.filter((order) => order.isBid);
  const asks = plan.orders.filter((order) => !order.isBid);
  assert.equal(bids.every((order) => BigInt(order.price) % config.tickSize === 0n), true);
  assert.equal(asks.every((order) => BigInt(order.price) % config.tickSize === 0n), true);
  assert.equal(bids.every((order) => BigInt(order.price) < 210n), true);
  assert.equal(asks.every((order) => BigInt(order.price) > 190n), true);
});

test("uses the anchor when the order book is empty", () => {
  const plan = buildLiquidityPlan(config, { bestBid: null, bestAsk: null }, 3, "empty");
  assert.equal(plan.midpoint, "200");
});

test("rejects a manipulated midpoint outside the anchor guard", () => {
  assert.throws(
    () => buildLiquidityPlan(config, { bestBid: "900", bestAsk: "1100" }, 1, "guard"),
    /anchor guard/,
  );
});

test("generates an exact-out buy action within the configured cap", () => {
  const action = chooseTestTrade(config, { bestBid: "190", bestAsk: "200" }, () => 0.99);
  assert.equal(action.kind, "exact_out_buy");
  assert.equal(action.functionName, "swap_exact_out");
  assert.equal(action.args[1], true);
  assert.equal(action.args[2], "10");
});

test("rounds the buy fee budget up for small Localnet trades", () => {
  const action = chooseTestTrade(
    { ...config, tickSize: 10n, feeBps: 30n },
    { bestBid: "190", bestAsk: "210" },
    () => 0,
  );
  assert.equal(action.kind, "exact_in_buy");
  assert.equal(action.args[2], "23");
});

test("seeded randomness is reproducible", () => {
  const left = createSeededRandom(42);
  const right = createSeededRandom(42);
  assert.deepEqual([left(), left(), left()], [right(), right(), right()]);
});

test("random liquidity remains reproducible, aligned, and bounded", () => {
  const randomizedConfig = {
    ...config,
    priceVolatilityTicks: 3,
    priceMeanReversionBps: 1_500n,
    maxCycleMoveBps: 500n,
    minSpreadBps: 50n,
    maxSpreadBps: 250n,
    levelJitterTicks: 2,
    minOrderLots: 2,
    maxOrderLots: 12,
  };
  const left = buildLiquidityPlan(
    randomizedConfig,
    { bestBid: "190", bestAsk: "210" },
    7,
    "seeded",
    createSeededRandom(99),
  );
  const right = buildLiquidityPlan(
    randomizedConfig,
    { bestBid: "190", bestAsk: "210" },
    7,
    "seeded",
    createSeededRandom(99),
  );

  assert.deepEqual(left, right);
  assert.equal(BigInt(left.midpoint) % randomizedConfig.tickSize, 0n);
  assert.equal(BigInt(left.spreadBps) >= randomizedConfig.minSpreadBps, true);
  assert.equal(BigInt(left.spreadBps) <= randomizedConfig.maxSpreadBps, true);
  for (const order of left.orders) {
    const size = BigInt(order.size);
    assert.equal(BigInt(order.price) % randomizedConfig.tickSize, 0n);
    assert.equal(size % randomizedConfig.lotSize, 0n);
    assert.equal(size >= BigInt(randomizedConfig.minOrderLots) * randomizedConfig.lotSize, true);
    assert.equal(size <= BigInt(randomizedConfig.maxOrderLots) * randomizedConfig.lotSize, true);
  }
  assert.equal(new Set(left.orders.map((order) => order.size)).size > 1, true);
});

test("generates the configured number of random orders with both sides", () => {
  const plan = buildLiquidityPlan(
    { ...config, batchOrderCount: 50 },
    { bestBid: "190", bestAsk: "210" },
    8,
    "batch",
    createSeededRandom(123),
  );
  assert.equal(plan.orders.length, 50);
  assert.equal(plan.orders.filter((order) => order.isBid).length, 25);
  assert.equal(plan.orders.filter((order) => !order.isBid).length, 25);
  assert.equal(new Set(plan.orders.map((order) => order.clientOrderId)).size, 50);
});

test("randomizes trade quantity inside the configured lot range", () => {
  const values = [0, 0.99];
  const action = chooseTestTrade(
    { ...config, minTradeLots: 1, maxTradeLots: 5 },
    { bestBid: "190", bestAsk: "210" },
    () => values.shift(),
  );
  assert.equal(action.kind, "exact_in_buy");
  assert.equal(action.args[3], "50");
});
