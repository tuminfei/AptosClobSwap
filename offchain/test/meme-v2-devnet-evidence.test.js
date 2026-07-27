import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  buildMemeV2DevnetCanaryEvidence,
  DEVNET_CANARY_TRANSACTION_SPECS,
} from "../src/meme-v2-devnet-evidence.js";
import {
  REQUIRED_CANARY_TRANSACTIONS,
} from "../src/meme-v2-release-acceptance.js";

const moduleAddress = `0x${"1".repeat(64)}`;
const controllerAddress = `0x${"2".repeat(64)}`;
const actors = [
  `0x${"3".repeat(64)}`,
  `0x${"4".repeat(64)}`,
];
const gitCommit = "a".repeat(40);
const sourceBundleSha256 = "b".repeat(64);
const startedAt = "2026-07-27T00:00:00Z";
const endedAt = "2026-07-27T01:00:00Z";
const timestamp = String(Date.parse("2026-07-27T00:30:00Z") * 1_000);

function hash(index) {
  return `0x${index.toString(16).padStart(64, "0")}`;
}

function fixture() {
  const canaryConfig = {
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
  const canaryConfigBytes = Buffer.from(
    `${JSON.stringify(canaryConfig, null, 2)}\n`,
  );
  const canaryConfigSha256 = createHash("sha256")
    .update(canaryConfigBytes)
    .digest("hex");
  const runTransactions = [];
  const transactions = new Map();
  REQUIRED_CANARY_TRANSACTIONS.forEach((scenario, index) => {
    const spec = DEVNET_CANARY_TRANSACTION_SPECS[scenario];
    const transactionHash = hash(index + 1);
    const args = ["0"];
    if (Object.hasOwn(spec, "lastArgument")) args.push(spec.lastArgument);
    const eventData = { ...(spec.eventData ?? {}) };
    const transaction = {
      type: "user_transaction",
      success: true,
      hash: transactionHash,
      sender: actors[index % actors.length],
      version: String(1000 + index),
      timestamp,
      gas_used: "100000",
      max_gas_amount: "200000",
      payload: {
        function: `${moduleAddress}::${spec.module}::${spec.functions[0]}`,
        arguments: args,
      },
      events: [{
        type: `${moduleAddress}${spec.events[0]}`,
        data: eventData,
      }],
    };
    runTransactions.push({ scenario, transactionHash });
    transactions.set(transactionHash, transaction);
  });
  const observations = Object.fromEntries([
    "preGraduationTransferRejected",
    "deadlineRejected",
    "slippageRejected",
    "adapterRevocationRejectedGraduation",
    "indexRebuildReconciled",
  ].map((name) => [name, {
    passed: true,
    evidence: `retained evidence for ${name}`,
    reviewedBy: "Canary Reviewer",
  }]));
  const input = {
    deployment: {
      network: "devnet",
      chainId: 243,
      ledgerVersion: "999",
      moduleAddress,
      clobAddress: moduleAddress,
      memeAddress: moduleAddress,
      controllerAddress,
      templateId: "9001",
      deploymentMode: "devnet-canary",
      canaryPolicy: "devnet-canary-v1",
      canaryConfigSha256,
    },
    auditManifest: {
      gitCommit,
      scopeDirty: false,
      releaseEligible: true,
      scope: { sourceBundleSha256 },
      automatedGates: { sensitiveMoveCallers: { status: "pass" } },
    },
    canaryConfig,
    canaryConfigBytes,
    run: {
      schemaVersion: 2,
      gitCommit,
      preparedAt: "2026-07-26T23:00:00Z",
      startedAt,
      endedAt,
      actors,
      observations,
      transactions: runTransactions,
    },
    transactions,
    creationEnabled: false,
    adapterAuthorized: true,
  };
  input.auditManifestBytes = Buffer.from(
    `${JSON.stringify(input.auditManifest)}\n`,
  );
  input.run.bindings = {
    network: "devnet",
    chainId: "243",
    moduleAddress,
    controllerAddress,
    deploymentLedgerVersion: "999",
    canaryPolicy: "devnet-canary-v1",
    templateId: "9001",
    auditedGitCommit: gitCommit,
    sourceBundleSha256,
    auditManifestSha256: createHash("sha256")
      .update(input.auditManifestBytes)
      .digest("hex"),
    auditAttestationSha256: "c".repeat(64),
    findingsRegisterSha256: "d".repeat(64),
    canaryConfigSha256,
    actorSetSha256: createHash("sha256")
      .update(JSON.stringify(actors))
      .digest("hex"),
  };
  return input;
}

test("verifies Devnet canary transactions and builds release evidence and Gas", () => {
  const report = buildMemeV2DevnetCanaryEvidence(fixture());

  assert.equal(report.evidence.passed, true);
  assert.equal(report.evidence.verifiedTransactions, true);
  assert.equal(
    report.evidence.transactions.length,
    REQUIRED_CANARY_TRANSACTIONS.length,
  );
  assert.equal(report.gasReport.network, "devnet");
  assert.equal(report.gasReport.transactions.length, 6);
  assert.equal(report.gasReport.requirements.initialGraduationOrders, "4");
  assert.equal(
    report.gasReport.requirements.automaticGraduationMinimumHeadroomBps,
    "3000",
  );
});

test("blocks an undeclared sender, wrong entry function, and missing event", () => {
  const input = fixture();
  const createHashValue = input.run.transactions.find(
    ({ scenario }) => scenario === "create_meme",
  ).transactionHash;
  const curveHashValue = input.run.transactions.find(
    ({ scenario }) => scenario === "curve_buy",
  ).transactionHash;
  const pauseHashValue = input.run.transactions.find(
    ({ scenario }) => scenario === "emergency_pause",
  ).transactionHash;
  input.transactions.get(createHashValue).sender = `0x${"9".repeat(64)}`;
  input.transactions.get(curveHashValue).payload.function =
    `${moduleAddress}::meme_launchpad::sell_exact_in`;
  input.transactions.get(pauseHashValue).events = [];

  const report = buildMemeV2DevnetCanaryEvidence(input);
  assert.equal(report.evidence.passed, false);
  const violations = report.evidence.violations.join("\n");
  assert.match(violations, /create_meme.sender/);
  assert.match(violations, /curve_buy.payload.function/);
  assert.match(violations, /emergency_pause is missing expected event/);
  assert.equal(report.gasReport, null);
});

test("blocks transactions outside the canary window and weak Gas headroom", () => {
  const input = fixture();
  const createHashValue = input.run.transactions.find(
    ({ scenario }) => scenario === "create_meme",
  ).transactionHash;
  input.transactions.get(createHashValue).timestamp =
    String(Date.parse("2026-07-28T00:00:00Z") * 1_000);

  let report = buildMemeV2DevnetCanaryEvidence(input);
  assert.match(report.evidence.violations.join("\n"), /declared canary window/);

  const gasInput = fixture();
  const graduationHash = gasInput.run.transactions.find(
    ({ scenario }) => scenario === "automatic_graduation",
  ).transactionHash;
  gasInput.transactions.get(graduationHash).gas_used = "150000";
  report = buildMemeV2DevnetCanaryEvidence(gasInput);
  assert.equal(report.evidence.passed, false);
  assert.match(
    report.evidence.violations.join("\n"),
    /at least 3000 bps is required/,
  );
  assert.equal(report.gasReport, null);
});

test("blocks incomplete observations and creation left enabled", () => {
  const input = fixture();
  input.run.observations.deadlineRejected = {
    passed: false,
    evidence: "PENDING",
    reviewedBy: "PENDING",
  };
  input.creationEnabled = true;
  input.adapterAuthorized = false;

  const report = buildMemeV2DevnetCanaryEvidence(input);
  assert.equal(report.evidence.passed, false);
  const violations = report.evidence.violations.join("\n");
  assert.match(violations, /deadlineRejected.passed/);
  assert.match(violations, /deadlineRejected.evidence/);
  assert.match(violations, /deadlineRejected.reviewedBy/);
  assert.match(violations, /creation must be disabled/);
  assert.match(violations, /Adapter authorization must be restored/);
});

test("blocks a run record whose audited identity bindings drift", () => {
  const input = fixture();
  input.run.bindings.moduleAddress = `0x${"9".repeat(64)}`;
  input.run.bindings.auditManifestSha256 = "0".repeat(64);

  const report = buildMemeV2DevnetCanaryEvidence(input);
  assert.equal(report.evidence.passed, false);
  const violations = report.evidence.violations.join("\n");
  assert.match(violations, /run binding: run.bindings.moduleAddress/);
  assert.match(violations, /run binding: run.bindings.auditManifestSha256/);
  assert.equal(report.gasReport, null);
});
