import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDependencyReport,
  inspectDependencyModules,
  REQUIRED_MODULES,
} from "../src/network-deps.js";

function compatibleModules(address) {
  return Object.entries(REQUIRED_MODULES[address]).map(([name, functions]) => ({
    abi: {
      name,
      exposed_functions: functions.map((functionName) => ({ name: functionName })),
    },
  }));
}

test("accepts networks exposing every required module function", () => {
  const report = inspectDependencyModules({
    "0x5": compatibleModules("0x5"),
    "0x7": compatibleModules("0x7"),
  });
  assert.equal(report.compatible, true);
  assert.match(formatDependencyReport(report), /Result: COMPATIBLE/);
});

test("rejects a missing dependency account", () => {
  const report = inspectDependencyModules({
    "0x5": compatibleModules("0x5"),
    "0x7": [],
  });
  assert.equal(report.compatible, false);
  assert.equal(report.addresses[1].modules.every((module) => !module.present), true);
  assert.match(formatDependencyReport(report), /MISSING module market_types/);
});

test("reports missing public functions", () => {
  const modules = compatibleModules("0x5");
  modules[0].abi.exposed_functions = modules[0].abi.exposed_functions.filter(
    (entry) => entry.name !== "post_only",
  );
  const report = inspectDependencyModules({
    "0x5": modules,
    "0x7": compatibleModules("0x7"),
  });
  assert.equal(report.compatible, false);
  assert.deepEqual(report.addresses[0].modules[0].missingFunctions, ["post_only"]);
});
