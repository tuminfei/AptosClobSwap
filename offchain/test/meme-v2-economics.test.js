import assert from "node:assert/strict";
import test from "node:test";
import {
  assertMemeV2EconomicReport,
  buildMemeV2EconomicReport,
  quoteBuy,
  quoteSell,
} from "../src/meme-v2-economics.js";

function config() {
  return {
    policy: "economic-model-v1",
    templateId: "1",
    launch: {
      enabled: true,
      fixedSupply: "1000000000000000",
      decimals: "8",
      virtualAptReserve: "10000000000",
      graduationAptThreshold: "5000000000",
      creationFeeOctas: "0",
      curveFeeBps: "100",
      creatorFeeShareBps: "2000",
    },
    graduation: {
      priceScale: "100000000",
      sizeScale: "100000000",
      tickSize: "10",
      lotSize: "100",
      takerFeeBps: "30",
      liquidityBps: "8000",
      orderStepBps: "100",
      orderCountPerSide: "4",
    },
    simulation: {
      grossBuyStepOctas: "100000000",
      roundTripProbeGrossApt: "100000000",
      maxTrades: "10000",
      sensitivityGraduationThresholds: [
        "2500000000",
        "5000000000",
        "10000000000",
      ],
    },
  };
}

test("matches the Move curve quote examples", () => {
  const initial = {
    tokenReserve: 1_000_000n,
    realAptReserve: 0n,
    virtualAptReserve: 50_000n,
  };
  const buy = quoteBuy(initial, 10_000n, 100n, 2_000n);
  assert.deepEqual(buy, {
    tokenOut: 165_275n,
    netAptIn: 9_900n,
    totalFee: 100n,
    protocolFee: 80n,
    creatorFee: 20n,
  });
  const sell = quoteSell({
    tokenReserve: initial.tokenReserve - buy.tokenOut,
    realAptReserve: buy.netAptIn,
    virtualAptReserve: initial.virtualAptReserve,
  }, buy.tokenOut, 100n, 2_000n);
  assert.equal(sell.grossAptOut, 9_899n);
  assert.equal(sell.aptOut, 9_801n);
});

test("produces a deterministic eight-order economic report", () => {
  const report = assertMemeV2EconomicReport(config(), {
    configSha256: "a".repeat(64),
  });
  assert.equal(report.passed, true);
  assert.equal(report.graduation.netAptReserve, "5000000000");
  assert.equal(report.graduation.trades, "51");
  assert.equal(report.initialLiquidity.orders.length, 8);
  assert.equal(report.initialLiquidity.orders[0].side, "bid");
  assert.equal(report.initialLiquidity.orders[4].side, "ask");
  assert.equal(report.initialLiquidity.orders.every(({ price }) =>
    BigInt(price) % 10n === 0n), true);
  assert.equal(report.roundTrip.profitable, false);
  assert.equal(
    BigInt(report.graduation.protocolFees)
      + BigInt(report.graduation.creatorFees),
    BigInt(report.graduation.totalFees),
  );
});

test("sensitivity thresholds increase cost and reduce token reserve", () => {
  const { sensitivity } = buildMemeV2EconomicReport(config());
  assert.deepEqual(
    sensitivity.map(({ graduationAptThreshold }) => graduationAptThreshold),
    ["2500000000", "5000000000", "10000000000"],
  );
  for (let index = 1; index < sensitivity.length; index += 1) {
    assert.ok(BigInt(sensitivity[index].grossAptIn)
      > BigInt(sensitivity[index - 1].grossAptIn));
    assert.ok(BigInt(sensitivity[index].tokenReserveAtGraduation)
      < BigInt(sensitivity[index - 1].tokenReserveAtGraduation));
    assert.ok(BigInt(sensitivity[index].anchorPrice)
      > BigInt(sensitivity[index - 1].anchorPrice));
  }
});

test("rejects unsafe or non-eight-order baseline parameters", () => {
  const wrongPolicy = config();
  wrongPolicy.policy = "devnet-canary-v1";
  assert.throws(() => buildMemeV2EconomicReport(wrongPolicy), /policy must equal/);

  const tooManySteps = config();
  tooManySteps.graduation.orderStepBps = "2500";
  assert.throws(
    () => buildMemeV2EconomicReport(tooManySteps),
    /orderStepBps.*below 10000/,
  );

  const unsupportedCreationFee = config();
  unsupportedCreationFee.launch.creationFeeOctas = "10000000";
  assert.throws(
    () => buildMemeV2EconomicReport(unsupportedCreationFee),
    /creationFeeOctas must be 0/,
  );

  const sixOrders = config();
  sixOrders.graduation.orderCountPerSide = "3";
  const report = buildMemeV2EconomicReport(sixOrders);
  assert.equal(report.passed, false);
  assert.equal(
    report.checks.find(({ name }) => name === "initial ladder has eight orders").pass,
    false,
  );
});
