import {
  Account,
  Aptos,
  AptosConfig,
  Ed25519PrivateKey,
  Network,
} from "@aptos-labs/ts-sdk";
import { fetchDependencyReport } from "../src/network-deps.js";

function accountFromKey(value) {
  return Account.fromPrivateKey({ privateKey: new Ed25519PrivateKey(value) });
}

export function optionValue(result) {
  const value = Array.isArray(result) ? result[0] : result;
  if (value == null) return null;
  if (typeof value === "object" && Array.isArray(value.vec)) {
    return value.vec.length === 0 ? null : String(value.vec[0]);
  }
  return String(value);
}

export function booleanValue(result) {
  const value = Array.isArray(result) ? result[0] : result;
  return value === true || value === "true";
}

export class BotExecutor {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this.aptos = new Aptos(new AptosConfig({
      network: config.network === "local" ? Network.CUSTOM : Network.DEVNET,
      fullnode: config.restUrl,
      clientConfig: { http2: false },
    }));
    this.maker = config.mode === "live" ? accountFromKey(config.makerPrivateKey) : null;
    this.taker = config.mode === "live" ? accountFromKey(config.takerPrivateKey) : null;
  }

  async preflight() {
    if (this.config.mode === "dry-run") {
      this.log("preflight", { mode: "dry-run", quoteApi: this.config.quoteApi });
      return;
    }
    const report = await fetchDependencyReport(this.config.restUrl, (url, init) => fetch(url, {
      ...init,
      signal: AbortSignal.timeout(15_000),
    }));
    if (Number(report.chainId) !== this.config.chainId || !report.compatible) {
      throw new Error(`Live bot requires compatible ${this.config.network} chain ID ${this.config.chainId}`);
    }
    const response = await fetch(`${this.config.restUrl}/accounts/${this.config.moduleAddress}/modules`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`BOT_MODULE_ADDRESS is not published on ${this.config.network}`);
    const modules = await response.json();
    if (!modules.some((module) => module.abi?.name === "swap_router")) {
      throw new Error("BOT_MODULE_ADDRESS does not publish swap_router");
    }
    this.log("preflight", {
      mode: "live",
      network: this.config.network,
      chainId: report.chainId,
      maker: this.maker.accountAddress.toString(),
      taker: this.taker.accountAddress.toString(),
    });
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
      const [result] = await this.aptos.viewJson({
        payload: {
          function: `${this.config.moduleAddress}::swap_router::${functionName}`,
          typeArguments: [],
          functionArguments: [this.config.marketId.toString()],
        },
      });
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
    const result = await this.aptos.viewJson({
      payload: {
        function: `${this.config.moduleAddress}::swap_market_registry::market_enabled`,
        typeArguments: [],
        functionArguments: [this.config.marketId.toString()],
      },
    });
    return booleanValue(result);
  }

  async submit(account, functionName, args) {
    const payload = {
      function: `${this.config.moduleAddress}::swap_router::${functionName}`,
      typeArguments: [],
      functionArguments: args,
    };
    if (this.config.mode === "dry-run") {
      this.log("dry_run_transaction", { function: functionName, args });
      return { hash: `dry-run-${functionName}` };
    }

    const transaction = await this.aptos.transaction.build.simple({
      sender: account.accountAddress,
      data: payload,
      options: { maxGasAmount: this.config.maxGasAmount },
    });
    const simulationPromise = this.aptos.transaction.simulate.simple({
      signerPublicKey: account.publicKey,
      transaction,
    });
    let timeout;
    let simulation;
    try {
      [simulation] = await Promise.race([
        simulationPromise,
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            const error = new Error(`Simulation timed out after ${this.config.simulationTimeoutMs} ms`);
            error.code = "BOT_SIMULATION_TIMEOUT";
            reject(error);
          }, this.config.simulationTimeoutMs);
        }),
      ]);
    } catch (error) {
      if (error.code !== "BOT_SIMULATION_TIMEOUT" || this.config.network !== "local") throw error;
      this.log("local_simulation_timeout", { function: functionName });
    } finally {
      clearTimeout(timeout);
    }
    if (simulation && !simulation.success) throw new Error(`Simulation failed: ${simulation.vm_status}`);
    const pending = await this.aptos.signAndSubmitTransaction({ signer: account, transaction });
    const executed = await this.aptos.waitForTransaction({ transactionHash: pending.hash });
    if (!executed.success) throw new Error(`Transaction failed: ${executed.vm_status}`);
    this.log("transaction_committed", { function: functionName, hash: executed.hash });
    return executed;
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
