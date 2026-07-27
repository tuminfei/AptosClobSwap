import assert from "node:assert/strict";
import test from "node:test";
import {
  assertMemeV2CanaryConfig,
  inspectMemeV2CanaryConfig,
} from "../src/meme-v2-canary.js";

function config() {
  return {
    policy: "devnet-canary-v1",
    templateId: "9001",
    launch: {
      enabled: true,
      fixedSupply: "100000000000",
      decimals: "8",
      virtualAptReserve: "10000000",
      graduationAptThreshold: "5000000",
      curveFeeBps: "100",
      creatorFeeShareBps: "2000",
    },
    graduation: {
      priceScale: "100000000",
      sizeScale: "100000000",
      tickSize: "10",
      lotSize: "100",
      takerFeeBps: "30",
      liquidityBps: "7000",
      orderStepBps: "100",
      orderCountPerSide: "2",
    },
  };
}

test("accepts the reviewed low-exposure Devnet canary profile", () => {
  const report = assertMemeV2CanaryConfig(config());
  assert.equal(report.pass, true);
  assert.equal(report.templateId, "9001");
  assert.equal(report.limits.maximumRealAptExposureOctas, "10000000");
  assert.equal(report.limits.maximumInitialOrders, "4");
});

test("blocks excessive APT exposure and initial order count", () => {
  const candidate = config();
  candidate.launch.graduationAptThreshold = "10000001";
  candidate.graduation.orderCountPerSide = "4";
  const report = inspectMemeV2CanaryConfig(candidate);

  assert.equal(report.pass, false);
  assert.match(report.violations.join("\n"), /graduationAptThreshold/);
  assert.match(report.violations.join("\n"), /orderCountPerSide/);
});

test("requires a dedicated canary policy and template namespace", () => {
  const candidate = config();
  candidate.policy = "production";
  candidate.templateId = "7";

  assert.throws(
    () => assertMemeV2CanaryConfig(candidate),
    /policy must equal devnet-canary-v1.*templateId must be between 9000 and 9999/,
  );
});
