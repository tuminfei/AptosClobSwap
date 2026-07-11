import { readFile, writeFile } from "node:fs/promises";
import { BotExecutor } from "./executor.js";
import { loadBotConfig } from "./config.js";
import { buildLiquidityPlan, chooseTestTrade, createSeededRandom } from "./strategy.js";

const config = loadBotConfig();
const random = createSeededRandom(config.seed);
const sessionId = Date.now().toString(36).slice(-6);
let stopping = false;

function log(event, details = {}) {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), event, ...details }));
}

async function loadState() {
  if (config.mode !== "live") return [];
  try {
    const state = JSON.parse(await readFile(config.stateFile, "utf8"));
    if (state.moduleAddress !== config.moduleAddress || state.marketId !== config.marketId.toString()) return [];
    return Array.isArray(state.activeOrders) ? state.activeOrders : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function saveState(activeOrders) {
  if (config.mode !== "live") return;
  await writeFile(config.stateFile, `${JSON.stringify({
    moduleAddress: config.moduleAddress,
    marketId: config.marketId.toString(),
    activeOrders,
  }, null, 2)}\n`, { mode: 0o600 });
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const executor = new BotExecutor(config, log);
let activeOrders = [];

async function cancelTrackedOrders(orderIds) {
  for (let offset = 0; offset < orderIds.length; offset += config.orderTransactionSize) {
    const batch = orderIds.slice(offset, offset + config.orderTransactionSize);
    try {
      await executor.cancelBatch(batch);
      const cancelled = new Set(batch);
      activeOrders = activeOrders.filter((value) => !cancelled.has(value));
      await saveState(activeOrders);
      log("order_batch_cancelled", { count: batch.length });
    } catch (error) {
      log("cancel_batch_failed", { count: batch.length, reason: error.message });
    }
  }
}

async function placeOrderBatches(orders, staleOrders) {
  const placedIds = [];
  let staleOffset = 0;
  try {
    for (let offset = 0; offset < orders.length; offset += config.orderTransactionSize) {
      const batch = orders.slice(offset, offset + config.orderTransactionSize);
      await executor.placeBatch(batch);
      const batchIds = batch.map((order) => order.clientOrderId);
      placedIds.push(...batchIds);
      activeOrders.push(...batchIds);
      await saveState(activeOrders);
      log("order_sub_batch_placed", {
        count: batch.length,
        placedCount: placedIds.length,
        totalCount: orders.length,
      });
      const staleBatch = staleOrders.slice(staleOffset, staleOffset + config.orderTransactionSize);
      if (staleBatch.length > 0) {
        await cancelTrackedOrders(staleBatch);
        staleOffset += staleBatch.length;
      }
    }
  } catch (error) {
    log("order_batch_placement_failed", { placedCount: placedIds.length, reason: error.message });
    await cancelTrackedOrders(placedIds);
    throw error;
  }
  await cancelTrackedOrders(staleOrders.slice(staleOffset));
}

async function cancelActiveOrders() {
  await cancelTrackedOrders([...activeOrders]);
}

async function runCycle(cycle) {
  if (!await executor.isMarketEnabled()) {
    log("cycle_skipped", { cycle, reason: "market_paused" });
    return;
  }
  const market = await executor.getBestPrices();
  const plan = buildLiquidityPlan(config, market, cycle, sessionId, random);
  log("cycle_started", {
    cycle,
    market,
    observedMidpoint: plan.observedMidpoint,
    midpoint: plan.midpoint,
    spreadBps: plan.spreadBps,
  });

  const staleOrders = [...activeOrders];
  await placeOrderBatches(plan.orders, staleOrders);
  const prices = plan.orders.map((order) => BigInt(order.price));
  const sizes = plan.orders.map((order) => BigInt(order.size));
  log("order_batch_placed", {
    count: plan.orders.length,
    bidCount: plan.orders.filter((order) => order.isBid).length,
    askCount: plan.orders.filter((order) => !order.isBid).length,
    minimumPrice: prices.reduce((left, right) => left < right ? left : right).toString(),
    maximumPrice: prices.reduce((left, right) => left > right ? left : right).toString(),
    minimumSize: sizes.reduce((left, right) => left < right ? left : right).toString(),
    maximumSize: sizes.reduce((left, right) => left > right ? left : right).toString(),
  });
  if (random() < config.tradeProbability) {
    const action = chooseTestTrade(config, { bestBid: plan.bestBid, bestAsk: plan.bestAsk }, random);
    try {
      await executor.trade(action);
      log("test_trade", { kind: action.kind, args: action.args });
    } catch (error) {
      log("test_trade_failed", { kind: action.kind, args: action.args, reason: error.message });
    }
  }
  log("cycle_completed", { cycle, activeOrderCount: activeOrders.length });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    stopping = true;
    log("shutdown_requested", { signal });
  });
}

async function main() {
  await executor.preflight();
  activeOrders = await loadState();
  let cycle = 1;
  try {
    while (!stopping && (config.maxCycles === 0 || cycle <= config.maxCycles)) {
      const cycleStartedAt = Date.now();
      try {
        await runCycle(cycle);
      } catch (error) {
        log("cycle_failed", { cycle, reason: error.message });
      }
      cycle += 1;
      if (!stopping && (config.maxCycles === 0 || cycle <= config.maxCycles)) {
        await sleep(Math.max(0, config.orderIntervalMs - (Date.now() - cycleStartedAt)));
      }
    }
  } finally {
    if (config.cleanupOnExit) await cancelActiveOrders();
  }
}

main().catch((error) => {
  log("bot_failed", { reason: error.message });
  process.exitCode = 1;
});
