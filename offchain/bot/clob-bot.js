import { BotExecutor } from "./executor.js";
import { createSeededRandom } from "./random.js";
import { JsonStateStore, runPeriodicWorker } from "./runtime.js";
import { buildLiquidityPlan, chooseTestTrade } from "./strategy.js";

export class ClobBot {
  constructor(config, { chain, log, shutdown }) {
    this.config = config;
    this.log = log;
    this.shutdown = shutdown;
    this.random = createSeededRandom(config.seed);
    this.sessionId = Date.now().toString(36).slice(-6);
    this.executor = new BotExecutor(config, log, chain);
    this.activeOrders = [];
    this.state = new JsonStateStore(
      config.stateFile,
      {
        moduleAddress: config.moduleAddress,
        marketId: config.marketId.toString(),
      },
      { enabled: config.mode === "live" },
    );
  }

  async preflight() {
    await this.executor.preflight();
    const saved = await this.state.load({ activeOrders: [] });
    this.activeOrders = Array.isArray(saved.activeOrders) ? saved.activeOrders : [];
  }

  async saveState() {
    await this.state.save({ activeOrders: this.activeOrders });
  }

  async cancelTrackedOrders(orderIds) {
    for (let offset = 0; offset < orderIds.length; offset += this.config.orderTransactionSize) {
      const batch = orderIds.slice(offset, offset + this.config.orderTransactionSize);
      try {
        await this.executor.cancelBatch(batch);
        const cancelled = new Set(batch);
        this.activeOrders = this.activeOrders.filter((value) => !cancelled.has(value));
        await this.saveState();
        this.log("order_batch_cancelled", { worker: "clob", count: batch.length });
      } catch (error) {
        this.log("cancel_batch_failed", {
          worker: "clob",
          count: batch.length,
          reason: error.message,
        });
      }
    }
  }

  async placeOrderBatches(orders, staleOrders) {
    const placedIds = [];
    let staleOffset = 0;
    try {
      for (let offset = 0; offset < orders.length; offset += this.config.orderTransactionSize) {
        const batch = orders.slice(offset, offset + this.config.orderTransactionSize);
        await this.executor.placeBatch(batch);
        const batchIds = batch.map((order) => order.clientOrderId);
        placedIds.push(...batchIds);
        this.activeOrders.push(...batchIds);
        await this.saveState();
        this.log("order_sub_batch_placed", {
          worker: "clob",
          count: batch.length,
          placedCount: placedIds.length,
          totalCount: orders.length,
        });
        const staleBatch = staleOrders.slice(
          staleOffset,
          staleOffset + this.config.orderTransactionSize,
        );
        if (staleBatch.length > 0) {
          await this.cancelTrackedOrders(staleBatch);
          staleOffset += staleBatch.length;
        }
      }
    } catch (error) {
      this.log("order_batch_placement_failed", {
        worker: "clob",
        placedCount: placedIds.length,
        reason: error.message,
      });
      await this.cancelTrackedOrders(placedIds);
      throw error;
    }
    await this.cancelTrackedOrders(staleOrders.slice(staleOffset));
  }

  async runCycle(cycle) {
    if (!await this.executor.isMarketEnabled()) {
      this.log("cycle_skipped", { worker: "clob", cycle, reason: "market_paused" });
      return;
    }
    const market = await this.executor.getBestPrices();
    const plan = buildLiquidityPlan(
      this.config,
      market,
      cycle,
      this.sessionId,
      this.random,
    );
    this.log("cycle_started", {
      worker: "clob",
      cycle,
      market,
      observedMidpoint: plan.observedMidpoint,
      midpoint: plan.midpoint,
      spreadBps: plan.spreadBps,
    });

    const staleOrders = [...this.activeOrders];
    await this.placeOrderBatches(plan.orders, staleOrders);
    const prices = plan.orders.map((order) => BigInt(order.price));
    const sizes = plan.orders.map((order) => BigInt(order.size));
    this.log("order_batch_placed", {
      worker: "clob",
      count: plan.orders.length,
      bidCount: plan.orders.filter((order) => order.isBid).length,
      askCount: plan.orders.filter((order) => !order.isBid).length,
      minimumPrice: prices.reduce((left, right) => left < right ? left : right).toString(),
      maximumPrice: prices.reduce((left, right) => left > right ? left : right).toString(),
      minimumSize: sizes.reduce((left, right) => left < right ? left : right).toString(),
      maximumSize: sizes.reduce((left, right) => left > right ? left : right).toString(),
    });
    if (this.random() < this.config.tradeProbability) {
      const action = chooseTestTrade(
        this.config,
        { bestBid: plan.bestBid, bestAsk: plan.bestAsk },
        this.random,
      );
      try {
        await this.executor.trade(action);
        this.log("test_trade", {
          worker: "clob",
          kind: action.kind,
          args: action.args,
        });
      } catch (error) {
        this.log("test_trade_failed", {
          worker: "clob",
          kind: action.kind,
          args: action.args,
          reason: error.message,
        });
      }
    }
    this.log("cycle_completed", {
      worker: "clob",
      cycle,
      activeOrderCount: this.activeOrders.length,
    });
  }

  async run() {
    try {
      await runPeriodicWorker({
        intervalMs: this.config.orderIntervalMs,
        maxCycles: this.config.maxCycles,
        isStopping: this.shutdown.isStopping,
        runCycle: async (cycle) => {
          try {
            await this.runCycle(cycle);
          } catch (error) {
            this.log("cycle_failed", {
              worker: "clob",
              cycle,
              reason: error.message,
            });
          }
        },
      });
    } finally {
      if (this.config.cleanupOnExit) {
        await this.cancelTrackedOrders([...this.activeOrders]);
      }
    }
  }
}
