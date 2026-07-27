import assert from "node:assert/strict";
import test from "node:test";
import {
  inspectMemeV2AuditFindings,
} from "../src/meme-v2-audit-findings.js";

const sourceBundleSha256 = "a".repeat(64);
const auditReportSha256 = "b".repeat(64);

function register(findings = []) {
  return {
    schemaVersion: 1,
    registerId: "meme-v2-audit-findings-v1",
    auditReportReference: "audit-report-v1.pdf",
    sourceBundleSha256,
    auditReportSha256,
    finalizedAt: "2026-07-27T00:00:00Z",
    findings,
  };
}

function baseFinding(overrides = {}) {
  return {
    id: "AUD-001",
    severity: "P1",
    status: "fixed",
    title: "Authorization validation",
    component: "meme_market_adapter",
    reportReference: "Section 4.1",
    fixCommit: "c".repeat(40),
    retestEvidenceSha256: "d".repeat(64),
    retestedBy: "Independent Auditor",
    retestedAt: "2026-07-27T01:00:00Z",
    ...overrides,
  };
}

test("accepts fixed release-blocking findings and allows open P3 observations", () => {
  const report = inspectMemeV2AuditFindings(register([
    baseFinding(),
    baseFinding({
      id: "AUD-002",
      severity: "P3",
      status: "open",
      title: "Documentation improvement",
    }),
  ]), { sourceBundleSha256, auditReportSha256 });

  assert.equal(report.pass, true);
  assert.equal(report.releaseReady, true);
  assert.deepEqual(report.violations, []);
  assert.equal(report.counts.fixed, 1);
  assert.equal(report.counts.openP3, 1);
});

test("blocks every open P0, P1, and confirmed P2 finding", () => {
  const findings = ["P0", "P1", "P2"].map((severity, index) =>
    baseFinding({
      id: `AUD-00${index + 1}`,
      severity,
      status: "open",
    }));
  const report = inspectMemeV2AuditFindings(register(findings));

  assert.equal(report.pass, false);
  assert.equal(report.releaseReady, false);
  assert.equal(report.counts.openP0, 1);
  assert.equal(report.counts.openP1, 1);
  assert.equal(report.counts.openAcceptedP2, 1);
  assert.match(report.violations.join("\n"), /openP0 must equal 0/);
  assert.match(report.violations.join("\n"), /openP1 must equal 0/);
  assert.match(report.violations.join("\n"), /openAcceptedP2 must equal 0/);
});

test("requires fix and independent retest evidence for resolved findings", () => {
  const finding = baseFinding();
  delete finding.fixCommit;
  delete finding.retestEvidenceSha256;
  delete finding.retestedBy;
  delete finding.retestedAt;

  const report = inspectMemeV2AuditFindings(register([finding]));
  const violations = report.violations.join("\n");
  assert.equal(report.pass, false);
  assert.match(violations, /fixCommit/);
  assert.match(violations, /retestEvidenceSha256/);
  assert.match(violations, /retestedBy/);
  assert.match(violations, /retestedAt/);
});

test("requires reviewed rationale for rejected or duplicate report entries", () => {
  const report = inspectMemeV2AuditFindings(register([
    baseFinding({
      status: "rejected",
      fixCommit: undefined,
      retestEvidenceSha256: undefined,
      retestedBy: undefined,
      retestedAt: undefined,
    }),
  ]));

  assert.equal(report.pass, false);
  assert.match(report.violations.join("\n"), /rationale/);
  assert.match(report.violations.join("\n"), /reviewedBy/);
  assert.match(report.violations.join("\n"), /reviewedAt/);
});

test("rejects duplicate IDs and source or report digest drift", () => {
  const report = inspectMemeV2AuditFindings(
    register([baseFinding(), baseFinding()]),
    {
      sourceBundleSha256: "e".repeat(64),
      auditReportSha256: "f".repeat(64),
    },
  );

  const violations = report.violations.join("\n");
  assert.equal(report.pass, false);
  assert.match(violations, /duplicate id AUD-001/);
  assert.match(violations, /must match the reviewed source/);
  assert.match(violations, /must match the audit attestation/);
});
