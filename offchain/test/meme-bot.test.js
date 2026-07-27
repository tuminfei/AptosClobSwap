import assert from "node:assert/strict";
import test from "node:test";
import { MemeBot } from "../bot/meme-bot.js";
import {
  BUY_PAUSE_REASON,
  MEME_STATUS,
} from "../bot/meme-strategy.js";

class MemoryState {
  value = null;

  async load(fallback) {
    return this.value ?? structuredClone(fallback);
  }

  async save(value) {
    this.value = structuredClone(value);
  }
}

test("creates, trades, graduates, rotates, and creates the next Meme", async () => {
  const calls = [];
  const launches = [];
  let lifecycleStatus = MEME_STATUS.CREATED;
  let walletInventory = 0n;
  const executor = {
    preflight: async () => {},
    creationEnabled: async () => true,
    launchCount: async () => BigInt(launches.length),
    lifecycle: async (launchId) => ({
      templateId: "0",
      creator: "0x1",
      metadataAddress: `0xmeta${launchId}`,
      status: lifecycleStatus,
      pauseReason: lifecycleStatus === MEME_STATUS.BUY_PAUSED
        ? BUY_PAUSE_REASON.GRADUATION_THRESHOLD
        : 0,
    }),
    curve: async () => ({
      realAptReserve: "100000",
      graduationAptThreshold: "500000",
    }),
    assetBalance: async () => walletInventory,
    createMeme: async ({ symbol }) => {
      const launchId = String(launches.length);
      launches.push(launchId);
      calls.push(`create:${symbol}`);
      return {
        events: [{
          type: "0xcafe::meme_events::MemeCreated",
          data: { launch_id: launchId, metadata: `0xmeta${launchId}` },
        }],
      };
    },
    createdEvent: (transaction) => transaction.events[0],
    quoteBuy: async () => ({ tokenOut: 10_000n }),
    buy: async (launchId) => {
      calls.push(`buy:${launchId}`);
      lifecycleStatus = MEME_STATUS.CURVE_ACTIVE;
      walletInventory += 10_000n;
      return {
        events: [{
          type: "0xcafe::meme_events::CurveTrade",
          data: {
            is_buy: true,
            amount_in: "100000",
            amount_out: "10000",
            real_apt_reserve_after: "100000",
          },
        }],
      };
    },
    quoteSell: async () => ({ aptOut: 1_000n }),
    sell: async (launchId, tokenIn) => {
      calls.push(`sell:${launchId}:${tokenIn}`);
      lifecycleStatus = MEME_STATUS.BUY_PAUSED;
      walletInventory -= tokenIn;
      return {
        events: [{
          type: "0xcafe::meme_events::CurveTrade",
          data: {
            is_buy: false,
            amount_in: String(tokenIn),
            amount_out: "1000",
            real_apt_reserve_after: "500000",
          },
        }],
      };
    },
    tradeEvent: (transaction) => transaction.events[0],
    graduate: async (launchId) => {
      calls.push(`graduate:${launchId}`);
      lifecycleStatus = MEME_STATUS.CLOB_ACTIVE;
      return {
        events: [{
          type: "0xcafe::meme_events::MemeGraduated",
          data: { market_id: "7" },
        }],
      };
    },
    graduatedEvent: (transaction) => transaction.events[0],
    marketId: async () => lifecycleStatus === MEME_STATUS.CLOB_ACTIVE ? "7" : null,
  };
  const config = {
    mode: "live",
    moduleAddress: "0xcafe",
    meme: {
      templateId: 0n,
      stateFile: "unused.json",
      seed: 1,
      maxLaunches: 0,
      namePrefix: "Test Meme",
      symbolPrefix: "TME",
      iconUri: "",
      projectUri: "",
      deadlineSecs: 600,
      slippageBps: 500,
      buyProbability: 0,
      minBuyOctas: 100_000n,
      maxBuyOctas: 100_000n,
      minSellBps: 2_000,
      maxSellBps: 2_000,
      autoGraduate: true,
      rotateOnGraduation: true,
    },
  };
  const chain = {
    maker: { accountAddress: { toString: () => "0x1" } },
    taker: { accountAddress: { toString: () => "0x2" } },
  };
  const bot = new MemeBot(config, {
    chain,
    executor,
    log: () => {},
    shutdown: { isStopping: () => false },
    random: () => 0.9,
    state: new MemoryState(),
  });

  await bot.preflight();
  await bot.runCycle(1);
  await bot.runCycle(2);
  await bot.runCycle(3);
  await bot.runCycle(4);
  lifecycleStatus = MEME_STATUS.CREATED;
  await bot.runCycle(5);

  assert.equal(launches.length, 2);
  assert.deepEqual(calls.map((call) => call.split(":")[0]), [
    "create",
    "buy",
    "sell",
    "graduate",
    "create",
    "buy",
  ]);
  assert.equal(bot.data.launchId, "1");
  assert.equal(bot.data.completedMarketIds.includes("7"), true);
});

test("reconciles stale persisted inventory before choosing a sell size", async () => {
  const state = new MemoryState();
  state.value = {
    launchId: "3",
    metadataAddress: "0xmeta3",
    name: "Test Meme #3",
    symbol: "TME3",
    inventory: "1000",
    launchesCreated: 1,
    completedMarketIds: [],
  };
  let walletInventory = 250n;
  let sold = null;
  const events = [];
  const executor = {
    preflight: async () => {},
    assetBalance: async () => walletInventory,
    lifecycle: async () => ({
      templateId: "0",
      creator: "0x1",
      metadataAddress: "0xmeta3",
      status: MEME_STATUS.CURVE_ACTIVE,
      pauseReason: BUY_PAUSE_REASON.NONE,
    }),
    curve: async () => ({
      realAptReserve: "100000",
      graduationAptThreshold: "500000",
    }),
    quoteSell: async () => ({ aptOut: 10n }),
    sell: async (_launchId, tokenIn) => {
      sold = tokenIn;
      walletInventory -= tokenIn;
      return {
        events: [{
          type: "0xcafe::meme_events::CurveTrade",
          data: {
            is_buy: false,
            amount_in: String(tokenIn),
            amount_out: "10",
            real_apt_reserve_after: "99990",
          },
        }],
      };
    },
    tradeEvent: (transaction) => transaction.events[0],
  };
  const config = {
    mode: "live",
    moduleAddress: "0xcafe",
    meme: {
      templateId: 0n,
      stateFile: "unused.json",
      seed: 1,
      maxLaunches: 0,
      namePrefix: "Test Meme",
      symbolPrefix: "TME",
      iconUri: "",
      projectUri: "",
      deadlineSecs: 600,
      slippageBps: 500,
      buyProbability: 0,
      minBuyOctas: 100_000n,
      maxBuyOctas: 100_000n,
      minSellBps: 2_000,
      maxSellBps: 2_000,
      autoGraduate: true,
      rotateOnGraduation: true,
    },
  };
  const chain = {
    maker: { accountAddress: { toString: () => "0x1" } },
    taker: { accountAddress: { toString: () => "0x2" } },
  };
  const bot = new MemeBot(config, {
    chain,
    executor,
    log: (event, details) => events.push({ event, details }),
    shutdown: { isStopping: () => false },
    random: () => 0.9,
    state,
  });

  await bot.preflight();
  await bot.runCycle(1);

  assert.equal(sold, 50n);
  assert.equal(bot.data.inventory, "200");
  assert.equal(events.some(({ event }) => event === "meme_inventory_reconciled"), true);
});
