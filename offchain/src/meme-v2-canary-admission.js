import { createHash } from "node:crypto";
import {
  inspectMemeV2AuditFindings,
} from "./meme-v2-audit-findings.js";
import {
  inspectMemeV2CanaryConfig,
} from "./meme-v2-canary.js";

const SHA256 = /^[0-9a-f]{64}$/;
const GIT_COMMIT = /^[0-9a-f]{40}$/;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function finalText(value) {
  return typeof value === "string"
    && value.trim() !== ""
    && !/(PENDING|TODO|TBD|REPLACE(?:_ME)?)/i.test(value);
}

function validDate(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function requireEqual(violations, field, actual, expected) {
  if (actual !== expected) violations.push(`${field} must equal ${expected}`);
}

function requireSha256(violations, field, value) {
  if (typeof value !== "string" || !SHA256.test(value)) {
    violations.push(`${field} must be a lowercase SHA-256 digest`);
  }
}

export function inspectMemeV2CanaryAdmission({
  auditManifest,
  auditManifestBytes,
  auditAttestation,
  auditAttestationBytes,
  auditFindings,
  auditFindingsBytes,
  canaryConfig,
  canaryConfigBytes,
  handoff,
  currentGitCommit,
  moveScopeDirty,
  moveScopeMatchesAuditCommit,
}) {
  const violations = [];
  if (!isObject(auditManifest)) {
    violations.push("auditManifest must be an object");
  } else {
    requireEqual(violations, "auditManifest.scopeDirty", auditManifest.scopeDirty, false);
    requireEqual(
      violations,
      "auditManifest.releaseEligible",
      auditManifest.releaseEligible,
      true,
    );
    requireEqual(
      violations,
      "auditManifest.automatedGates.sensitiveMoveCallers.status",
      auditManifest.automatedGates?.sensitiveMoveCallers?.status,
      "pass",
    );
    requireEqual(
      violations,
      "auditManifest.threatModel.status",
      auditManifest.threatModel?.status,
      "pass",
    );
    requireSha256(
      violations,
      "auditManifest.scope.sourceBundleSha256",
      auditManifest.scope?.sourceBundleSha256,
    );
    requireSha256(
      violations,
      "auditManifest.threatModel.modelSha256",
      auditManifest.threatModel?.modelSha256,
    );
    if (
      typeof auditManifest.gitCommit !== "string"
      || !GIT_COMMIT.test(auditManifest.gitCommit)
    ) {
      violations.push("auditManifest.gitCommit must be a lowercase Git commit");
    }
  }
  requireEqual(violations, "moveScopeDirty", moveScopeDirty, false);
  requireEqual(
    violations,
    "moveScopeMatchesAuditCommit",
    moveScopeMatchesAuditCommit,
    true,
  );

  if (!isObject(auditAttestation)) {
    violations.push("auditAttestation must be an object");
  } else {
    requireEqual(
      violations,
      "auditAttestation.schemaVersion",
      auditAttestation.schemaVersion,
      1,
    );
    requireEqual(
      violations,
      "auditAttestation.decision",
      auditAttestation.decision,
      "approved",
    );
    requireEqual(
      violations,
      "auditAttestation.sourceBundleSha256",
      auditAttestation.sourceBundleSha256,
      auditManifest?.scope?.sourceBundleSha256,
    );
    requireEqual(
      violations,
      "auditAttestation.threatModelSha256",
      auditAttestation.threatModelSha256,
      auditManifest?.threatModel?.modelSha256,
    );
    requireSha256(
      violations,
      "auditAttestation.reportSha256",
      auditAttestation.reportSha256,
    );
    requireSha256(
      violations,
      "auditAttestation.findingsRegisterSha256",
      auditAttestation.findingsRegisterSha256,
    );
    requireEqual(
      violations,
      "auditAttestation.findingsRegisterSha256",
      auditAttestation.findingsRegisterSha256,
      sha256(auditFindingsBytes),
    );
    if (!finalText(auditAttestation.auditor)) {
      violations.push("auditAttestation.auditor must identify the independent auditor");
    }
    if (!finalText(auditAttestation.reportReference)) {
      violations.push("auditAttestation.reportReference must be finalized");
    }
    if (!validDate(auditAttestation.signedAt)) {
      violations.push("auditAttestation.signedAt must be an ISO-8601 timestamp");
    }
  }

  const findings = inspectMemeV2AuditFindings(auditFindings, {
    sourceBundleSha256: auditManifest?.scope?.sourceBundleSha256,
    auditReportSha256: auditAttestation?.reportSha256,
  });
  violations.push(
    ...findings.violations.map((violation) => `audit findings: ${violation}`),
  );

  const canary = inspectMemeV2CanaryConfig(canaryConfig);
  violations.push(
    ...canary.violations.map((violation) => `canary config: ${violation}`),
  );
  const auditManifestSha256 = sha256(auditManifestBytes);
  const canaryConfigSha256 = sha256(canaryConfigBytes);
  if (handoff?.pass !== true) {
    violations.push("auditHandoff must pass verification");
  } else {
    requireEqual(
      violations,
      "auditHandoff.sourceBundleSha256",
      handoff.sourceBundleSha256,
      auditManifest?.scope?.sourceBundleSha256,
    );
    requireEqual(
      violations,
      "auditHandoff.auditManifestSha256",
      handoff.auditManifestSha256,
      auditManifestSha256,
    );
    requireEqual(
      violations,
      "auditHandoff.gitCommit",
      handoff.gitCommit,
      auditManifest?.gitCommit,
    );
  }

  return {
    schemaVersion: 1,
    pass: violations.length === 0,
    violations,
    sourceBundleSha256: auditManifest?.scope?.sourceBundleSha256 ?? null,
    auditManifestSha256,
    auditAttestationSha256: sha256(auditAttestationBytes),
    findingsRegisterSha256: sha256(auditFindingsBytes),
    canaryConfigSha256,
    canaryPolicy: canary.policy,
    templateId: canary.templateId,
    gitCommit: currentGitCommit,
    auditedGitCommit: auditManifest?.gitCommit ?? null,
    auditHandoff: handoff?.handoffDir ?? null,
    findings: findings.counts,
  };
}
