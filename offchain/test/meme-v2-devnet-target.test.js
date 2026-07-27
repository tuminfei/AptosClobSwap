import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMemeV2DevnetTargetEvidence,
  REQUIRED_CLOB_MODULES,
} from "../src/meme-v2-devnet-target.js";
import { REQUIRED_MODULES } from "../src/network-deps.js";

const moduleAddress = `0x${"1".repeat(64)}`;

function moduleAbi(address, name, functions = []) {
  return {
    bytecode: "0x001122",
    abi: {
      address,
      name,
      friends: [],
      exposed_functions: functions.map((functionName) => ({
        name: functionName,
        visibility: "public",
        is_entry: false,
        generic_type_params: [],
        params: [],
        return: [],
      })),
      structs: [],
    },
  };
}

function input() {
  const targetModules = REQUIRED_CLOB_MODULES.map((name) =>
    moduleAbi(moduleAddress, name));
  const dependencyModulesByAddress = Object.fromEntries(
    Object.entries(REQUIRED_MODULES).map(([address, modules]) => [
      address,
      Object.entries(modules).map(([name, functions]) =>
        moduleAbi(address, name, functions)),
    ]),
  );
  return {
    deployment: {
      network: "devnet",
      chainId: 243,
      moduleAddress,
      restUrl: "https://api.devnet.aptoslabs.com/v1",
    },
    deploymentBytes: Buffer.from('{"network":"devnet"}\n'),
    endpoint: "https://api.devnet.aptoslabs.com/v1",
    ledger: {
      chain_id: 243,
      ledger_version: "91809780",
      ledger_timestamp: "1785111476459457",
    },
    packageRegistry: {
      data: {
        packages: [{
          name: "AptosClobSwap",
          upgrade_policy: { policy: 1 },
          upgrade_number: "1",
          source_digest: "A".repeat(64),
          modules: REQUIRED_CLOB_MODULES.map((name) => ({ name })),
        }],
      },
    },
    targetModules,
    dependencyModulesByAddress,
  };
}

test("builds one version-pinned compatible Devnet target snapshot", () => {
  const report = buildMemeV2DevnetTargetEvidence(input());
  assert.equal(report.passed, true);
  assert.equal(report.chainId, "243");
  assert.equal(report.ledgerVersion, "91809780");
  assert.deepEqual(report.target.upgradePolicy, {
    code: "1",
    name: "compatible",
  });
  assert.equal(report.target.memeV2AlreadyPublished, false);
  assert.equal(report.dependencies.length, 2);
  assert.equal(
    report.dependencies.every(({ modules }) =>
      modules.every(({ bytecodeSha256, abiSha256 }) =>
        /^[0-9a-f]{64}$/.test(bytecodeSha256)
        && /^[0-9a-f]{64}$/.test(abiSha256))),
    true,
  );
});

test("rejects arbitrary and immutable target upgrade policies", () => {
  for (const policy of [0, 2]) {
    const candidate = input();
    candidate.packageRegistry.data.packages[0].upgrade_policy.policy = policy;
    const report = buildMemeV2DevnetTargetEvidence(candidate);
    assert.equal(report.passed, false);
    assert.match(
      report.violations.join("\n"),
      /target package uses compatible upgrade policy/,
    );
  }
});

test("rejects missing target modules and dependency functions", () => {
  const candidate = input();
  candidate.targetModules = candidate.targetModules.filter(
    ({ abi }) => abi.name !== "swap_router",
  );
  const marketTypes = candidate.dependencyModulesByAddress["0x7"].find(
    ({ abi }) => abi.name === "market_types",
  );
  marketTypes.abi.exposed_functions = marketTypes.abi.exposed_functions.filter(
    ({ name }) => name !== "new_market",
  );
  const report = buildMemeV2DevnetTargetEvidence(candidate);
  assert.equal(report.passed, false);
  assert.match(report.violations.join("\n"), /swap_router is missing/);
  assert.match(report.violations.join("\n"), /market_types missing new_market/);
});

test("rejects chain drift and a dependency ABI reporting the wrong address", () => {
  const candidate = input();
  candidate.deployment.chainId = 99;
  candidate.dependencyModulesByAddress["0x5"][0].abi.address = "0x7";
  const report = buildMemeV2DevnetTargetEvidence(candidate);
  assert.equal(report.passed, false);
  assert.match(report.violations.join("\n"), /deployment chain ID matches/);
  assert.match(
    report.violations.join("\n"),
    /module address, bytecode, or ABI hash is invalid/,
  );
});
