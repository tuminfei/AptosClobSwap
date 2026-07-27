import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGasReport,
  REQUIRED_GAS_SCENARIOS,
} from "../src/gas-report.js";

function records(gasUsed = "100000") {
  return REQUIRED_GAS_SCENARIOS.map((scenario) => ({
    scenario,
    function: `0xcafe::meme_launchpad::${scenario}`,
    transactionHash: `0x${scenario}`,
    gasUsed,
    maxGasAmount: "200000",
  }));
}

test("builds a complete precision-safe Gas report", () => {
  const report = buildGasReport({
    network: "local",
    chainId: 4,
    initialGraduationOrders: "4",
  }, records());

  assert.equal(report.transactions.length, 6);
  assert.equal(report.transactions[0].headroomBps, "5000");
  assert.equal(
    report.requirements.automaticGraduationMinimumHeadroomBps,
    "3000",
  );
  assert.equal(report.requirements.initialGraduationOrders, "4");
});

test("rejects missing scenarios and insufficient automatic graduation margin", () => {
  assert.throws(
    () => buildGasReport({}, records().slice(1)),
    /missing required Gas scenarios: create_meme/,
  );
  const values = records();
  values.find((record) => record.scenario === "automatic_graduation").gasUsed =
    "150000";
  assert.throws(
    () => buildGasReport({}, values),
    /at least 3000 bps is required/,
  );
});
