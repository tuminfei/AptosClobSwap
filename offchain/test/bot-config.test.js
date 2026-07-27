import assert from "node:assert/strict";
import test from "node:test";
import { loadBotConfig } from "../bot/config.js";

test("loads a bounded dry-run configuration by default", () => {
  const config = loadBotConfig({});
  assert.equal(config.mode, "dry-run");
  assert.equal(config.maxCycles, 1);
  assert.equal(config.levels, 2);
  assert.equal(config.orderSize, 100n);
  assert.equal(config.minOrderLots, 50);
  assert.equal(config.maxOrderLots, 200);
  assert.equal(config.priceVolatilityTicks, 2);
  assert.equal(config.orderIntervalMs, 2_000);
  assert.equal(config.batchOrderCount, 50);
  assert.equal(config.orderTransactionSize, 10);
  assert.equal(config.maxGasAmount, 200_000);
  assert.equal(config.simulationTimeoutMs, 2_000);
  assert.equal(config.clobEnabled, true);
  assert.equal(config.meme.enabled, false);
  assert.equal(config.meme.buyProbability, 0.75);
  assert.equal(config.meme.rotateOnGraduation, true);
});

test("rejects inverted random lot and spread ranges", () => {
  assert.throws(
    () => loadBotConfig({ BOT_MIN_ORDER_LOTS: "20", BOT_MAX_ORDER_LOTS: "10" }),
    /minimum lot counts/,
  );
  assert.throws(
    () => loadBotConfig({ BOT_MIN_SPREAD_BPS: "300", BOT_MAX_SPREAD_BPS: "100" }),
    /spread range/,
  );
});

test("accepts the legacy interval and bounds batch size", () => {
  assert.equal(loadBotConfig({ BOT_INTERVAL_MS: "3500" }).orderIntervalMs, 3_500);
  assert.throws(
    () => loadBotConfig({ BOT_BATCH_ORDER_COUNT: "101" }),
    /at most 100/,
  );
  assert.throws(() => loadBotConfig({ BOT_ORDER_TX_BATCH_SIZE: "101" }), /at most 100/);
  assert.throws(() => loadBotConfig({ BOT_SIMULATION_TIMEOUT_MS: "30001" }), /at most 30000/);
});

test("requires an explicit Devnet live confirmation", () => {
  assert.throws(
    () => loadBotConfig({ BOT_MODE: "live" }),
    /BOT_CONFIRM_LIVE=DEVNET_ONLY/,
  );
});

test("requires the active deployment chain ID in Devnet live mode", () => {
  assert.throws(
    () => loadBotConfig({
      BOT_MODE: "live",
      BOT_CONFIRM_LIVE: "DEVNET_ONLY",
    }),
    /BOT_CHAIN_ID from deployment\.json/,
  );
});

test("accepts an explicitly confirmed Localnet live configuration", () => {
  const config = loadBotConfig({
    BOT_MODE: "live",
    BOT_NETWORK: "local",
    BOT_CONFIRM_LIVE: "LOCAL_ONLY",
    BOT_CHAIN_ID: "164",
    BOT_MODULE_ADDRESS: "0xcafe",
    BOT_MAKER_PRIVATE_KEY: "0x11",
    BOT_TAKER_PRIVATE_KEY: "0x22",
  });
  assert.equal(config.network, "local");
  assert.equal(config.chainId, 164);
});

test("rejects a shared maker and taker key", () => {
  assert.throws(
    () => loadBotConfig({
      BOT_MODE: "live",
      BOT_CONFIRM_LIVE: "DEVNET_ONLY",
      BOT_CHAIN_ID: "243",
      BOT_MODULE_ADDRESS: "0xcafe",
      BOT_MAKER_PRIVATE_KEY: "0x11",
      BOT_TAKER_PRIVATE_KEY: "0x11",
    }),
    /must differ/,
  );
});

test("rejects order sizes that are not lot-aligned", () => {
  assert.throws(
    () => loadBotConfig({ BOT_LOT_SIZE: "10", BOT_ORDER_SIZE: "101" }),
    /lot-aligned/,
  );
});

test("requires live mode and bounded amounts for the Meme Bot", () => {
  assert.throws(
    () => loadBotConfig({ BOT_MEME_ENABLED: "true" }),
    /requires BOT_MODE=live/,
  );
  assert.throws(
    () => loadBotConfig({
      BOT_MEME_MIN_BUY_OCTAS: "200",
      BOT_MEME_MAX_BUY_OCTAS: "100",
    }),
    /must not exceed/,
  );
  assert.throws(
    () => loadBotConfig({
      BOT_MEME_MIN_SELL_BPS: "5000",
      BOT_MEME_MAX_SELL_BPS: "4000",
    }),
    /sell BPS range/,
  );
});
