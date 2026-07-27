const SHA256 = /^[0-9a-f]{64}$/;
const GIT_COMMIT = /^[0-9a-f]{40}$/;
const FINDING_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SEVERITIES = new Set(["P0", "P1", "P2", "P3"]);
const STATUSES = new Set(["open", "fixed", "rejected", "duplicate"]);

function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function validDate(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function finalText(value) {
  return typeof value === "string"
    && value.trim() !== ""
    && !/(PENDING|TODO|TBD|REPLACE(?:_ME)?)/i.test(value);
}

function requireFinalText(violations, path, value) {
  if (!finalText(value)) violations.push(`${path} must be finalized text`);
}

function requireSha256(violations, path, value) {
  if (typeof value !== "string" || !SHA256.test(value)) {
    violations.push(`${path} must be a lowercase SHA-256 digest`);
  }
}

function checkFixedFinding(violations, path, finding) {
  if (typeof finding.fixCommit !== "string" || !GIT_COMMIT.test(finding.fixCommit)) {
    violations.push(`${path}.fixCommit must be a lowercase 40-character Git commit`);
  }
  requireSha256(
    violations,
    `${path}.retestEvidenceSha256`,
    finding.retestEvidenceSha256,
  );
  requireFinalText(violations, `${path}.retestedBy`, finding.retestedBy);
  if (!validDate(finding.retestedAt)) {
    violations.push(`${path}.retestedAt must be an ISO-8601 timestamp`);
  }
}

function checkClosedWithoutFix(violations, path, finding) {
  requireFinalText(violations, `${path}.rationale`, finding.rationale);
  requireFinalText(violations, `${path}.reviewedBy`, finding.reviewedBy);
  if (!validDate(finding.reviewedAt)) {
    violations.push(`${path}.reviewedAt must be an ISO-8601 timestamp`);
  }
}

export function inspectMemeV2AuditFindings(register, expected = {}) {
  const violations = [];
  const findings = Array.isArray(register?.findings) ? register.findings : [];
  const seenIds = new Set();
  const counts = {
    total: findings.length,
    openP0: 0,
    openP1: 0,
    openAcceptedP2: 0,
    openP3: 0,
    fixed: 0,
    rejected: 0,
    duplicate: 0,
  };

  if (!isObject(register)) {
    return {
      pass: false,
      releaseReady: false,
      violations: ["audit findings register must be a JSON object"],
      counts,
    };
  }

  if (register.schemaVersion !== 1) {
    violations.push("auditFindings.schemaVersion must equal 1");
  }
  requireFinalText(violations, "auditFindings.registerId", register.registerId);
  requireFinalText(
    violations,
    "auditFindings.auditReportReference",
    register.auditReportReference,
  );
  requireSha256(
    violations,
    "auditFindings.sourceBundleSha256",
    register.sourceBundleSha256,
  );
  requireSha256(
    violations,
    "auditFindings.auditReportSha256",
    register.auditReportSha256,
  );
  if (!validDate(register.finalizedAt)) {
    violations.push("auditFindings.finalizedAt must be an ISO-8601 timestamp");
  }
  if (
    expected.sourceBundleSha256 != null
    && register.sourceBundleSha256 !== expected.sourceBundleSha256
  ) {
    violations.push("auditFindings.sourceBundleSha256 must match the reviewed source");
  }
  if (
    expected.auditReportSha256 != null
    && register.auditReportSha256 !== expected.auditReportSha256
  ) {
    violations.push("auditFindings.auditReportSha256 must match the audit attestation");
  }
  if (!Array.isArray(register.findings)) {
    violations.push("auditFindings.findings must be an array");
  }

  for (const [index, finding] of findings.entries()) {
    const itemPath = `auditFindings.findings[${index}]`;
    if (!isObject(finding)) {
      violations.push(`${itemPath} must be an object`);
      continue;
    }
    if (typeof finding.id !== "string" || !FINDING_ID.test(finding.id)) {
      violations.push(`${itemPath}.id must be a stable finding identifier`);
    } else if (seenIds.has(finding.id)) {
      violations.push(`auditFindings.findings contains duplicate id ${finding.id}`);
    } else {
      seenIds.add(finding.id);
    }
    if (!SEVERITIES.has(finding.severity)) {
      violations.push(`${itemPath}.severity must be P0, P1, P2, or P3`);
    }
    if (!STATUSES.has(finding.status)) {
      violations.push(
        `${itemPath}.status must be open, fixed, rejected, or duplicate`,
      );
    }
    requireFinalText(violations, `${itemPath}.title`, finding.title);
    requireFinalText(violations, `${itemPath}.component`, finding.component);
    requireFinalText(
      violations,
      `${itemPath}.reportReference`,
      finding.reportReference,
    );

    if (finding.status === "fixed") {
      counts.fixed += 1;
      checkFixedFinding(violations, itemPath, finding);
    } else if (finding.status === "rejected") {
      counts.rejected += 1;
      checkClosedWithoutFix(violations, itemPath, finding);
    } else if (finding.status === "duplicate") {
      counts.duplicate += 1;
      checkClosedWithoutFix(violations, itemPath, finding);
    } else if (finding.status === "open") {
      if (finding.severity === "P0") counts.openP0 += 1;
      if (finding.severity === "P1") counts.openP1 += 1;
      if (finding.severity === "P2") counts.openAcceptedP2 += 1;
      if (finding.severity === "P3") counts.openP3 += 1;
    }
  }

  for (const name of ["openP0", "openP1", "openAcceptedP2"]) {
    if (counts[name] > 0) {
      violations.push(`auditFindings.${name} must equal 0; found ${counts[name]}`);
    }
  }

  return {
    pass: violations.length === 0,
    releaseReady:
      violations.length === 0
      && counts.openP0 === 0
      && counts.openP1 === 0
      && counts.openAcceptedP2 === 0,
    violations,
    counts,
  };
}

export function assertMemeV2AuditFindings(register, expected = {}) {
  const report = inspectMemeV2AuditFindings(register, expected);
  if (!report.pass) {
    throw new Error(
      `Meme V2 audit findings check failed: ${report.violations.join("; ")}`,
    );
  }
  return report;
}
