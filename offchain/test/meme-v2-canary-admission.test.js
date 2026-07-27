import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  inspectMemeV2CanaryAdmission,
} from "../src/meme-v2-canary-admission.js";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function canaryConfig() {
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

function fixture() {
  const sourceBundleSha256 = "a".repeat(64);
  const threatModelSha256 = "b".repeat(64);
  const reportSha256 = "c".repeat(64);
  const auditedGitCommit = "d".repeat(40);
  const auditManifest = {
    schemaVersion: 1,
    gitCommit: auditedGitCommit,
    scopeDirty: false,
    releaseEligible: true,
    scope: { sourceBundleSha256 },
    threatModel: { status: "pass", modelSha256: threatModelSha256 },
    automatedGates: { sensitiveMoveCallers: { status: "pass" } },
  };
  const auditManifestBytes = Buffer.from(`${JSON.stringify(auditManifest)}\n`);
  const auditFindings = {
    schemaVersion: 1,
    registerId: "meme-v2-audit-findings-v1",
    auditReportReference: "audit-report.pdf",
    sourceBundleSha256,
    auditReportSha256: reportSha256,
    finalizedAt: "2026-07-27T00:00:00Z",
    findings: [],
  };
  const auditFindingsBytes = Buffer.from(`${JSON.stringify(auditFindings)}\n`);
  const config = canaryConfig();
  const canaryConfigBytes = Buffer.from(`${JSON.stringify(config)}\n`);
  const auditAttestation = {
    schemaVersion: 1,
    auditor: "Independent Auditor",
    decision: "approved",
    sourceBundleSha256,
    threatModelSha256,
    reportSha256,
    findingsRegisterSha256: sha256(auditFindingsBytes),
    signedAt: "2026-07-27T01:00:00Z",
    reportReference: "audit-report.pdf",
  };
  return {
    auditManifest,
    auditManifestBytes,
    auditAttestation,
    auditAttestationBytes: Buffer.from(`${JSON.stringify(auditAttestation)}\n`),
    auditFindings,
    auditFindingsBytes,
    canaryConfig: config,
    canaryConfigBytes,
    handoff: {
      pass: true,
      handoffDir: "/audit/handoff",
      sourceBundleSha256,
      auditManifestSha256: sha256(auditManifestBytes),
      gitCommit: auditedGitCommit,
    },
    currentGitCommit: "e".repeat(40),
    moveScopeDirty: false,
    moveScopeMatchesAuditCommit: true,
  };
}

test("admits a canary when the reviewed Move scope and external audit close", () => {
  const report = inspectMemeV2CanaryAdmission(fixture());

  assert.equal(report.pass, true);
  assert.deepEqual(report.violations, []);
  assert.equal(report.canaryPolicy, "devnet-canary-v1");
  assert.match(report.auditAttestationSha256, /^[0-9a-f]{64}$/);
  assert.equal(report.findings.openP0, 0);
  assert.equal(report.gitCommit, "e".repeat(40));
  assert.equal(report.auditedGitCommit, "d".repeat(40));
});

test("blocks dirty or changed Move scope and an unsigned audit", () => {
  const input = fixture();
  input.moveScopeDirty = true;
  input.moveScopeMatchesAuditCommit = false;
  input.auditAttestation.decision = "pending";

  const report = inspectMemeV2CanaryAdmission(input);
  const violations = report.violations.join("\n");
  assert.equal(report.pass, false);
  assert.match(violations, /moveScopeDirty must equal false/);
  assert.match(violations, /moveScopeMatchesAuditCommit must equal true/);
  assert.match(violations, /auditAttestation.decision must equal approved/);
});

test("blocks open findings and digest drift across audit artifacts", () => {
  const input = fixture();
  input.auditFindings.findings.push({
    id: "AUD-001",
    severity: "P1",
    status: "open",
    title: "Authorization bypass",
    component: "meme_market_adapter",
    reportReference: "Section 4.1",
  });
  input.auditAttestation.findingsRegisterSha256 = "f".repeat(64);
  input.handoff.auditManifestSha256 = "f".repeat(64);

  const report = inspectMemeV2CanaryAdmission(input);
  const violations = report.violations.join("\n");
  assert.equal(report.pass, false);
  assert.match(violations, /findingsRegisterSha256 must equal/);
  assert.match(violations, /auditFindings.openP1 must equal 0/);
  assert.match(violations, /auditHandoff.auditManifestSha256/);
});
