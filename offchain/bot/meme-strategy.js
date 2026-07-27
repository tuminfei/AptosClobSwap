import { randomBigInt, randomInteger } from "./random.js";

export const MEME_STATUS = Object.freeze({
  CREATED: 0,
  CURVE_ACTIVE: 1,
  BUY_PAUSED: 2,
  GRADUATING: 3,
  CLOB_ACTIVE: 4,
  CANCELLED: 5,
  EMERGENCY_PAUSED: 6,
});

export const BUY_PAUSE_REASON = Object.freeze({
  NONE: 0,
  GRADUATION_THRESHOLD: 1,
  ADMIN: 2,
});

export function applySlippage(amount, slippageBps) {
  const minimum = amount * BigInt(10_000 - slippageBps) / 10_000n;
  return minimum > 0n ? minimum : 1n;
}

export function chooseMemeAction(config, launch, random) {
  if (launch.status === MEME_STATUS.CLOB_ACTIVE) {
    return { kind: config.rotateOnGraduation ? "rotate" : "complete" };
  }
  if (launch.status === MEME_STATUS.CANCELLED) return { kind: "rotate" };
  if (
    launch.status === MEME_STATUS.GRADUATING
    || launch.status === MEME_STATUS.EMERGENCY_PAUSED
  ) {
    return { kind: "wait" };
  }
  if (launch.status === MEME_STATUS.BUY_PAUSED) {
    if (
      launch.pauseReason === BUY_PAUSE_REASON.GRADUATION_THRESHOLD
      && config.autoGraduate
    ) {
      return { kind: "graduate" };
    }
    return { kind: "wait" };
  }

  const inventory = BigInt(launch.inventory);
  const canSell = launch.status === MEME_STATUS.CURVE_ACTIVE && inventory > 0n;
  if (!canSell || random() < config.buyProbability) {
    return {
      kind: "buy",
      aptIn: randomBigInt(random, config.minBuyOctas, config.maxBuyOctas),
    };
  }

  const sellBps = randomInteger(random, config.minSellBps, config.maxSellBps);
  const proportional = inventory * BigInt(sellBps) / 10_000n;
  return {
    kind: "sell",
    tokenIn: proportional > 0n ? proportional : 1n,
    sellBps,
  };
}
