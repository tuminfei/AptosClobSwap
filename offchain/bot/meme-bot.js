import { createSeededRandom } from "./random.js";
import { JsonStateStore, runPeriodicWorker } from "./runtime.js";
import { applySlippage, chooseMemeAction } from "./meme-strategy.js";
import { MemeBotExecutor } from "./meme-executor.js";

function sameAddress(left, right) {
  const normalize = (value) => String(value).toLowerCase().replace(/^0x0+/, "0x");
  return normalize(left) === normalize(right);
}

function initialState() {
  return {
    launchId: null,
    metadataAddress: null,
    name: null,
    symbol: null,
    inventory: "0",
    launchesCreated: 0,
    completedMarketIds: [],
  };
}

export class MemeBot {
  constructor(config, {
    chain,
    log,
    shutdown,
    executor = null,
    random = null,
    state = null,
  }) {
    this.config = config;
    this.meme = config.meme;
    this.log = log;
    this.shutdown = shutdown;
    this.chain = chain;
    this.executor = executor ?? new MemeBotExecutor(config, log, chain);
    this.random = random ?? createSeededRandom(this.meme.seed);
    this.sessionId = Date.now().toString(36).slice(-5).toUpperCase();
    this.data = initialState();
    this.state = state ?? new JsonStateStore(
      this.meme.stateFile,
      {
        moduleAddress: config.moduleAddress,
        templateId: this.meme.templateId.toString(),
        trader: chain.taker?.accountAddress.toString() ?? "dry-run",
      },
      { enabled: config.mode === "live" },
    );
  }

  async preflight() {
    await this.executor.preflight();
    this.data = await this.state.load(initialState());
    if (this.data.launchId !== null) {
      this.data.launchId = String(this.data.launchId);
      this.data.inventory = String(this.data.inventory ?? "0");
    } else {
      await this.recoverLatestLaunch();
    }
    await this.reconcileInventory("startup");
  }

  async saveState() {
    await this.state.save(this.data);
  }

  async recoverLatestLaunch() {
    const count = await this.executor.launchCount();
    if (count === 0n) return;
    const launchId = count - 1n;
    const lifecycle = await this.executor.lifecycle(launchId);
    if (
      lifecycle.templateId === this.meme.templateId.toString()
      && sameAddress(lifecycle.creator, this.chain.maker.accountAddress)
      && lifecycle.status !== 4
      && lifecycle.status !== 5
    ) {
      this.data.launchId = launchId.toString();
      this.data.metadataAddress = lifecycle.metadataAddress;
      this.data.name = `${this.meme.namePrefix} #${launchId}`;
      this.data.symbol = this.tokenSymbol(launchId);
      this.data.inventory = "0";
      await this.saveState();
      this.log("meme_launch_recovered", {
        worker: "meme",
        launchId: this.data.launchId,
        status: lifecycle.status,
      });
    }
  }

  tokenSymbol(launchId) {
    return `${this.meme.symbolPrefix}${launchId.toString(36).toUpperCase()}`.slice(0, 10);
  }

  async createLaunch() {
    if (
      this.meme.maxLaunches > 0
      && this.data.launchesCreated >= this.meme.maxLaunches
    ) {
      return false;
    }
    if (!await this.executor.creationEnabled()) {
      throw new Error("Meme creation is disabled on-chain");
    }

    const predictedLaunchId = await this.executor.launchCount();
    const name = `${this.meme.namePrefix} #${predictedLaunchId} ${this.sessionId}`;
    const symbol = this.tokenSymbol(predictedLaunchId);
    const transaction = await this.executor.createMeme({ name, symbol });
    const event = this.executor.createdEvent(transaction);
    if (!event) throw new Error("Committed create_meme transaction has no MemeCreated event");
    const launchId = String(event.data.launch_id);
    if (launchId !== predictedLaunchId.toString()) {
      throw new Error(`Meme launch ID changed from ${predictedLaunchId} to ${launchId}`);
    }

    this.data = {
      ...this.data,
      launchId,
      metadataAddress: String(event.data.metadata),
      name,
      symbol,
      inventory: "0",
      launchesCreated: this.data.launchesCreated + 1,
    };
    await this.saveState();
    this.log("meme_created", {
      worker: "meme",
      launchId,
      metadataAddress: this.data.metadataAddress,
      name,
      symbol,
      launchesCreated: this.data.launchesCreated,
    });
    return true;
  }

  deadline() {
    return Math.floor(Date.now() / 1_000) + this.meme.deadlineSecs;
  }

  async reconcileInventory(reason) {
    if (this.data.launchId === null) return;
    if (!this.data.metadataAddress) {
      const lifecycle = await this.executor.lifecycle(this.data.launchId);
      this.data.metadataAddress = lifecycle.metadataAddress;
    }
    const actualInventory = await this.executor.assetBalance(
      this.chain.taker.accountAddress,
      this.data.metadataAddress,
    );
    const previousInventory = BigInt(this.data.inventory ?? "0");
    if (actualInventory === previousInventory) return;
    this.data.inventory = actualInventory.toString();
    await this.saveState();
    this.log("meme_inventory_reconciled", {
      worker: "meme",
      launchId: this.data.launchId,
      reason,
      previousInventory: previousInventory.toString(),
      actualInventory: this.data.inventory,
    });
  }

  async executeBuy(action) {
    const quote = await this.executor.quoteBuy(this.data.launchId, action.aptIn);
    const minimumTokenOut = applySlippage(quote.tokenOut, this.meme.slippageBps);
    const transaction = await this.executor.buy(
      this.data.launchId,
      action.aptIn,
      minimumTokenOut,
      this.deadline(),
    );
    const event = this.executor.tradeEvent(transaction);
    if (!event || String(event.data.is_buy) !== "true") {
      throw new Error("Committed Meme buy has no matching CurveTrade event");
    }
    const tokenOut = BigInt(event.data.amount_out);
    this.data.inventory = (BigInt(this.data.inventory) + tokenOut).toString();
    await this.saveState();
    this.log("meme_curve_buy", {
      worker: "meme",
      launchId: this.data.launchId,
      aptIn: String(event.data.amount_in),
      tokenOut: tokenOut.toString(),
      inventory: this.data.inventory,
      reserveAfter: String(event.data.real_apt_reserve_after),
    });
  }

  async executeSell(action) {
    const inventory = BigInt(this.data.inventory);
    const tokenIn = action.tokenIn > inventory ? inventory : action.tokenIn;
    if (tokenIn === 0n) return;
    const quote = await this.executor.quoteSell(this.data.launchId, tokenIn);
    const minimumAptOut = applySlippage(quote.aptOut, this.meme.slippageBps);
    const transaction = await this.executor.sell(
      this.data.launchId,
      tokenIn,
      minimumAptOut,
      this.deadline(),
    );
    const event = this.executor.tradeEvent(transaction);
    if (!event || String(event.data.is_buy) !== "false") {
      throw new Error("Committed Meme sell has no matching CurveTrade event");
    }
    const sold = BigInt(event.data.amount_in);
    this.data.inventory = (inventory - sold).toString();
    await this.saveState();
    this.log("meme_curve_sell", {
      worker: "meme",
      launchId: this.data.launchId,
      tokenIn: sold.toString(),
      aptOut: String(event.data.amount_out),
      inventory: this.data.inventory,
      reserveAfter: String(event.data.real_apt_reserve_after),
      sellBps: action.sellBps,
    });
  }

  async executeGraduation() {
    const transaction = await this.executor.graduate(this.data.launchId);
    const event = this.executor.graduatedEvent(transaction);
    const marketId = event
      ? String(event.data.market_id)
      : await this.executor.marketId(this.data.launchId);
    if (marketId === null) {
      throw new Error("Graduated Meme does not expose a CLOB market ID");
    }
    this.data.completedMarketIds = [
      ...this.data.completedMarketIds,
      marketId,
    ].slice(-50);
    await this.saveState();
    this.log("meme_graduated", {
      worker: "meme",
      launchId: this.data.launchId,
      marketId,
      completedMarkets: this.data.completedMarketIds.length,
    });
  }

  async rotateLaunch(reason) {
    const previous = {
      launchId: this.data.launchId,
      marketId: await this.executor.marketId(this.data.launchId),
      symbol: this.data.symbol,
    };
    this.data = {
      ...this.data,
      launchId: null,
      metadataAddress: null,
      name: null,
      symbol: null,
      inventory: "0",
    };
    await this.saveState();
    this.log("meme_rotated", { worker: "meme", reason, ...previous });
  }

  async runCycle(cycle) {
    if (this.data.launchId === null && !await this.createLaunch()) {
      this.log("meme_worker_completed", {
        worker: "meme",
        cycle,
        reason: "launch_limit_reached",
      });
      return { stop: true };
    }

    await this.reconcileInventory("cycle");
    const [lifecycle, curve] = await Promise.all([
      this.executor.lifecycle(this.data.launchId),
      this.executor.curve(this.data.launchId),
    ]);
    const action = chooseMemeAction(
      this.meme,
      {
        status: lifecycle.status,
        pauseReason: lifecycle.pauseReason,
        inventory: this.data.inventory,
      },
      this.random,
    );
    this.log("meme_cycle_started", {
      worker: "meme",
      cycle,
      launchId: this.data.launchId,
      status: lifecycle.status,
      action: action.kind,
      inventory: this.data.inventory,
      realAptReserve: curve.realAptReserve,
      graduationAptThreshold: curve.graduationAptThreshold,
    });

    if (action.kind === "buy") await this.executeBuy(action);
    if (action.kind === "sell") await this.executeSell(action);
    if (action.kind === "graduate") await this.executeGraduation();
    if (action.kind === "rotate") await this.rotateLaunch("clob_active");
    if (action.kind === "complete") return { stop: true };
    this.log("meme_cycle_completed", {
      worker: "meme",
      cycle,
      launchId: this.data.launchId,
      action: action.kind,
    });
    return undefined;
  }

  run() {
    return runPeriodicWorker({
      intervalMs: this.meme.intervalMs,
      maxCycles: this.meme.maxCycles,
      isStopping: this.shutdown.isStopping,
      runCycle: async (cycle) => {
        try {
          return await this.runCycle(cycle);
        } catch (error) {
          this.log("meme_cycle_failed", {
            worker: "meme",
            cycle,
            launchId: this.data.launchId,
            reason: error.message,
          });
          return undefined;
        }
      },
    });
  }
}
