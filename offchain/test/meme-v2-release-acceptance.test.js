import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  inspectMemeV2ReleaseAcceptance,
  REQUIRED_CANARY_CHECKS,
  REQUIRED_CANARY_TRANSACTIONS,
  REQUIRED_GAS_SCENARIOS,
  REQUIRED_RECOVERY_CHECKS,
  REQUIRED_RECOVERY_TRANSACTIONS,
} from "../src/meme-v2-release-acceptance.js";

const moduleAddress = `0x${"1".repeat(64)}`;
const controllerAddress = `0x${"2".repeat(64)}`;
const sourceBundleSha256 = "a".repeat(64);
const threatModelSha256 = "d".repeat(64);
const gitCommit = "b".repeat(40);

function transactionHash(index) {
  return `0x${index.toString(16).padStart(64, "0")}`;
}

function fixture() {
  const findingsRegisterSha256 = "6".repeat(64);
  const auditManifestSha256 = "d".repeat(64);
  const auditAttestationSha256 = "e".repeat(64);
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
  const identity = {
    schemaVersion: 1,
    network: "devnet",
    chainId: "243",
    gitCommit,
    moduleAddress,
    controllerAddress,
    sourceBundleSha256,
    canaryConfigSha256,
    creationEnabledAtEnd: false,
    passed: true,
  };
  const canaryTransactions = REQUIRED_CANARY_TRANSACTIONS.map(
    (scenario, index) => ({
      scenario,
      transactionHash: transactionHash(index + 1),
    }),
  );
  const gasTransactions = REQUIRED_GAS_SCENARIOS.map((scenario, index) => ({
    scenario,
    transactionHash: transactionHash(index + 100),
    gasUsed: "100000",
    maxGasAmount: "200000",
    headroomBps: scenario === "automatic_graduation" ? "5000" : "5000",
  }));
  return {
    record: {
      schemaVersion: 1,
      releaseId: "meme-v2-devnet-2026-07-27",
      status: "approved",
      network: "devnet",
      chainId: "243",
      gitCommit,
      moduleAddress,
      controllerAddress,
      sourceBundleSha256,
      canaryConfigSha256,
      findings: { openP0: 0, openP1: 0, openAcceptedP2: 0 },
      approvals: {
        securityReviewer: {
          name: "Security Reviewer",
          decision: "approved",
          approvedAt: "2026-07-27T01:00:00Z",
        },
        operationsReviewer: {
          name: "Operations Reviewer",
          decision: "approved",
          approvedAt: "2026-07-27T01:10:00Z",
        },
        releaseOperator: {
          name: "Release Operator",
          decision: "approved",
          approvedAt: "2026-07-27T01:20:00Z",
        },
      },
    },
    auditManifest: {
      gitCommit,
      scopeDirty: false,
      releaseEligible: true,
      scope: { sourceBundleSha256 },
      automatedGates: { sensitiveMoveCallers: { status: "pass" } },
      threatModel: {
        modelId: "meme-v2-threat-model-v1",
        status: "pass",
        modelSha256: threatModelSha256,
      },
    },
    auditAttestation: {
      auditor: "Independent Auditor",
      decision: "approved",
      sourceBundleSha256,
      threatModelSha256,
      reportSha256: "c".repeat(64),
      findingsRegisterSha256,
      signedAt: "2026-07-27T00:00:00Z",
    },
    auditFindings: {
      schemaVersion: 1,
      registerId: "meme-v2-audit-findings-v1",
      auditReportReference: "audit-report-v1.pdf",
      sourceBundleSha256,
      auditReportSha256: "c".repeat(64),
      finalizedAt: "2026-07-27T00:00:00Z",
      findings: [],
    },
    canaryConfig,
    canaryConfigBytes,
    canaryDeployment: {
      network: "devnet",
      chainId: 243,
      moduleAddress,
      clobAddress: moduleAddress,
      memeAddress: moduleAddress,
      controllerAddress,
      deploymentMode: "devnet-canary",
      canaryPolicy: "devnet-canary-v1",
      canaryConfigSha256,
      creationEnabled: false,
    },
    canaryEvidence: {
      ...identity,
      auditManifestSha256,
      auditAttestationSha256,
      findingsRegisterSha256,
      verifiedTransactions: true,
      adapterAuthorizedAtEnd: true,
      violations: [],
      checks: Object.fromEntries(
        REQUIRED_CANARY_CHECKS.map((name) => [name, true]),
      ),
      transactions: canaryTransactions,
    },
    recoveryEvidence: {
      ...identity,
      violations: [],
      checks: Object.fromEntries(
        REQUIRED_RECOVERY_CHECKS.map((name) => [name, true]),
      ),
      transactions: REQUIRED_RECOVERY_TRANSACTIONS.map((scenario, index) => ({
        scenario,
        transactionHash: transactionHash(index + 50),
      })),
    },
    gasReport: {
      network: "devnet",
      chainId: "243",
      moduleAddress,
      transactions: gasTransactions,
    },
    artifactDigests: {
      auditManifest: auditManifestSha256,
      auditAttestation: auditAttestationSha256,
      auditFindings: findingsRegisterSha256,
      canaryConfig: canaryConfigSha256,
      canaryDeployment: "f".repeat(64),
      canaryEvidence: "0".repeat(64),
      recoveryEvidence: "3".repeat(64),
      gasReport: "4".repeat(64),
    },
  };
}

test("binds every approved Devnet release artifact into one digest", () => {
  const report = inspectMemeV2ReleaseAcceptance(fixture());
  const repeated = inspectMemeV2ReleaseAcceptance(fixture());
  const changedApproval = fixture();
  changedApproval.record.approvals.releaseOperator.name = "Another Operator";
  const changed = inspectMemeV2ReleaseAcceptance(changedApproval);

  assert.equal(report.pass, true);
  assert.deepEqual(report.violations, []);
  assert.match(report.acceptanceDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(report.acceptanceDigestSha256, repeated.acceptanceDigestSha256);
  assert.notEqual(report.acceptanceDigestSha256, changed.acceptanceDigestSha256);
});

test("blocks canary evidence produced from different audit bytes", () => {
  const input = fixture();
  input.canaryEvidence.auditAttestationSha256 = "9".repeat(64);
  input.canaryEvidence.findingsRegisterSha256 = "8".repeat(64);

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  assert.match(
    report.violations.join("\n"),
    /canaryEvidence.auditAttestationSha256/,
  );
  assert.match(
    report.violations.join("\n"),
    /canaryEvidence.findingsRegisterSha256/,
  );
});

test("blocks a dirty or unsigned Move review target", () => {
  const input = fixture();
  input.auditManifest.scopeDirty = true;
  input.auditManifest.releaseEligible = false;
  input.auditAttestation.decision = "pending";

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  assert.equal(report.acceptanceDigestSha256, null);
  assert.match(report.violations.join("\n"), /scopeDirty must equal false/);
  assert.match(report.violations.join("\n"), /releaseEligible must equal true/);
  assert.match(
    report.violations.join("\n"),
    /auditAttestation.decision must equal approved/,
  );
});

test("blocks a missing or unsigned threat model", () => {
  const input = fixture();
  input.auditManifest.threatModel.status = "fail";
  input.auditAttestation.threatModelSha256 = "e".repeat(64);

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  assert.equal(report.acceptanceDigestSha256, null);
  assert.match(
    report.violations.join("\n"),
    /auditManifest.threatModel.status must equal pass/,
  );
  assert.match(
    report.violations.join("\n"),
    /auditAttestation.threatModelSha256/,
  );
});

test("blocks address, source, and canary configuration drift", () => {
  const input = fixture();
  input.canaryDeployment.memeAddress = `0x${"9".repeat(64)}`;
  input.canaryEvidence.sourceBundleSha256 = "9".repeat(64);
  input.record.canaryConfigSha256 = "8".repeat(64);

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  assert.match(report.violations.join("\n"), /canaryDeployment.memeAddress/);
  assert.match(
    report.violations.join("\n"),
    /canaryEvidence.sourceBundleSha256/,
  );
  assert.match(report.violations.join("\n"), /canary config SHA-256/);
});

test("blocks incomplete exercises, open findings, and weak Gas headroom", () => {
  const input = fixture();
  input.canaryEvidence.checks.emergencyPauseResume = false;
  input.canaryEvidence.transactions = input.canaryEvidence.transactions.filter(
    ({ scenario }) => scenario !== "vault_withdraw",
  );
  input.recoveryEvidence.checks.projectionRebuild = false;
  input.record.findings.openP1 = 1;
  input.gasReport.transactions.find(
    ({ scenario }) => scenario === "automatic_graduation",
  ).headroomBps = "2999";

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  const violations = report.violations.join("\n");
  assert.match(violations, /emergencyPauseResume/);
  assert.match(violations, /missing scenario vault_withdraw/);
  assert.match(violations, /projectionRebuild/);
  assert.match(violations, /record.findings.openP1/);
  assert.match(violations, /at least 3000 bps headroom/);
});

test("derives blocking finding counts instead of trusting the release record", () => {
  const input = fixture();
  input.auditFindings.findings.push({
    id: "AUD-017",
    severity: "P1",
    status: "open",
    title: "Authorization bypass",
    component: "meme_market_adapter",
    reportReference: "Section 4.2",
  });

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  const violations = report.violations.join("\n");
  assert.match(violations, /auditFindings.openP1 must equal 0; found 1/);
  assert.match(
    violations,
    /record.findings.openP1 must match the audit findings register/,
  );
});

test("requires the auditor to bind the exact findings register digest", () => {
  const input = fixture();
  input.auditAttestation.findingsRegisterSha256 = "7".repeat(64);

  const report = inspectMemeV2ReleaseAcceptance(input);
  assert.equal(report.pass, false);
  assert.match(
    report.violations.join("\n"),
    /auditAttestation.findingsRegisterSha256/,
  );
});
