import assert from "node:assert/strict";
import test from "node:test";
import {
  applySlippage,
  BUY_PAUSE_REASON,
  chooseMemeAction,
  MEME_STATUS,
} from "../bot/meme-strategy.js";

const config = {
  rotateOnGraduation: true,
  autoGraduate: true,
  buyProbability: 0.7,
  minBuyOctas: 50_000n,
  maxBuyOctas: 150_000n,
  minSellBps: 1_000,
  maxSellBps: 3_500,
};

test("forces the first curve action to buy and bounds its APT input", () => {
  const action = chooseMemeAction(
    config,
    { status: MEME_STATUS.CREATED, pauseReason: 0, inventory: "0" },
    () => 0.5,
  );
  assert.equal(action.kind, "buy");
  assert.equal(action.aptIn >= config.minBuyOctas, true);
  assert.equal(action.aptIn <= config.maxBuyOctas, true);
});

test("randomly sells a bounded part of acquired Meme inventory", () => {
  const values = [0.9, 0.5];
  const action = chooseMemeAction(
    config,
    { status: MEME_STATUS.CURVE_ACTIVE, pauseReason: 0, inventory: "10000" },
    () => values.shift(),
  );
  assert.equal(action.kind, "sell");
  assert.equal(action.tokenIn >= 1_000n, true);
  assert.equal(action.tokenIn <= 3_500n, true);
});

test("graduates only a threshold-paused launch and rotates after CLOB activation", () => {
  assert.equal(chooseMemeAction(
    config,
    {
      status: MEME_STATUS.BUY_PAUSED,
      pauseReason: BUY_PAUSE_REASON.GRADUATION_THRESHOLD,
      inventory: "1",
    },
    () => 0,
  ).kind, "graduate");
  assert.equal(chooseMemeAction(
    config,
    {
      status: MEME_STATUS.BUY_PAUSED,
      pauseReason: BUY_PAUSE_REASON.ADMIN,
      inventory: "1",
    },
    () => 0,
  ).kind, "wait");
  assert.equal(chooseMemeAction(
    config,
    { status: MEME_STATUS.CLOB_ACTIVE, pauseReason: 0, inventory: "1" },
    () => 0,
  ).kind, "rotate");
});

test("applies integer slippage without allowing a zero minimum", () => {
  assert.equal(applySlippage(10_000n, 500), 9_500n);
  assert.equal(applySlippage(1n, 500), 1n);
});
