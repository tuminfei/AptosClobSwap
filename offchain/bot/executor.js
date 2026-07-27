import { BotChain } from "./chain.js";
import { booleanValue, optionValue } from "./move-values.js";

export { booleanValue, optionValue };

export class BotExecutor {
  constructor(config, log, chain = new BotChain(config, log)) {
    this.config = config;
    this.log = log;
    this.chain = chain;
    this.maker = chain.maker;
    this.taker = chain.taker;
  }

  async preflight() {
    await this.chain.preflight(
      ["swap_router", "swap_market_registry", "swap_vault"],
      "clob",
    );
  }

  async getBestPrices() {
    if (this.config.mode === "dry-run") {
      const response = await fetch(`${this.config.quoteApi}/v1/markets/${this.config.marketId}/depth?limit=1`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Quote API depth failed with ${response.status}`);
      const depth = await response.json();
      return {
        bestBid: depth.bids[0]?.price ?? null,
        bestAsk: depth.asks[0]?.price ?? null,
      };
    }
    const view = async (functionName) => {
      const [result] = await this.chain.view(
        "swap_router",
        functionName,
        [this.config.marketId.toString()],
      );
      return optionValue(result);
    };
    const [bestBid, bestAsk] = await Promise.all([view("best_bid_price"), view("best_ask_price")]);
    return { bestBid, bestAsk };
  }

  async isMarketEnabled() {
    if (this.config.mode === "dry-run") {
      const response = await fetch(`${this.config.quoteApi}/v1/markets/${this.config.marketId}/status`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Quote API status failed with ${response.status}`);
      return Boolean((await response.json()).enabled);
    }
    const result = await this.chain.view(
      "swap_market_registry",
      "market_enabled",
      [this.config.marketId.toString()],
    );
    return booleanValue(result);
  }

  submit(account, functionName, args) {
    return this.chain.submit(account, "swap_router", functionName, args);
  }

  cancel(clientOrderId) {
    return this.submit(this.maker, "cancel_order_by_client_id", [
      this.config.marketId.toString(),
      clientOrderId,
    ]);
  }

  cancelBatch(clientOrderIds) {
    return this.submit(this.maker, "cancel_orders_by_client_id_batch", [
      this.config.marketId.toString(),
      clientOrderIds,
    ]);
  }

  place(order) {
    return this.submit(this.maker, "place_limit_order_with_client_id", [
      this.config.marketId.toString(),
      order.price,
      order.size,
      order.isBid,
      true,
      order.clientOrderId,
      this.config.maxMatchLimit,
    ]);
  }

  placeBatch(orders) {
    return this.submit(this.maker, "place_limit_orders_batch", [
      this.config.marketId.toString(),
      orders.map((order) => order.price),
      orders.map((order) => order.size),
      orders.map((order) => order.isBid),
      orders.map((order) => order.clientOrderId),
      this.config.maxMatchLimit,
    ]);
  }

  trade(action) {
    return this.submit(this.taker, action.functionName, action.args);
  }
}
