import { createHash } from "node:crypto";
import { inspectMemeV2CanaryConfig } from "./meme-v2-canary.js";
import { inspectMemeV2AuditFindings } from "./meme-v2-audit-findings.js";

export const REQUIRED_CANARY_CHECKS = Object.freeze([
  "preGraduationTransferRejected",
  "deadlineRejected",
  "slippageRejected",
  "adminBuyPause",
  "emergencyPauseResume",
  "automaticGraduation",
  "permissionlessGraduationRetry",
  "postGraduationClobTrade",
  "adapterRevocationRejectedGraduation",
  "indexRebuildReconciled",
  "creationClosedAtEnd",
]);

export const REQUIRED_CANARY_TRANSACTIONS = Object.freeze([
  "create_meme",
  "curve_buy",
  "curve_sell",
  "admin_buy_pause",
  "admin_buy_resume",
  "emergency_pause",
  "emergency_resume",
  "automatic_graduation",
  "permissionless_graduation",
  "clob_maker_order",
  "clob_ioc_fill",
  "cancel_order",
  "vault_withdraw",
  "adapter_revoke",
  "adapter_reauthorize",
  "creation_close",
]);

export const REQUIRED_RECOVERY_CHECKS = Object.freeze([
  "globalCreationSwitchClosed",
  "adapterRevocation",
  "launchEmergencyPause",
  "marketPause",
  "cancellationAvailableDuringContainment",
  "vaultWithdrawalAvailableDuringContainment",
  "unauthorizedGraduationRollback",
  "permissionlessGraduationAfterRecovery",
  "projectionRebuild",
  "ledgerLagWithinLimit",
  "creationClosedAtEnd",
]);

export const REQUIRED_RECOVERY_TRANSACTIONS = Object.freeze([
  "creation_close",
  "adapter_revoke",
  "launch_pause",
  "market_pause",
  "adapter_reauthorize",
  "launch_resume",
  "market_resume",
]);

export const REQUIRED_GAS_SCENARIOS = Object.freeze([
  "create_meme",
  "curve_buy",
  "curve_sell",
  "automatic_graduation",
  "permissionless_graduation",
  "post_graduation_clob_ioc",
]);

const REQUIRED_ARTIFACTS = Object.freeze([
  "auditManifest",
  "auditAttestation",
  "auditFindings",
  "canaryConfig",
  "canaryDeployment",
  "canaryEvidence",
  "recoveryEvidence",
  "gasReport",
]);

const REQUIRED_APPROVALS = Object.freeze([
  "securityReviewer",
  "operationsReviewer",
  "releaseOperator",
]);

const SHA256 = /^[0-9a-f]{64}$/;
const GIT_COMMIT = /^[0-9a-f]{40}$/;
const TRANSACTION_HASH = /^0x[0-9a-f]{64}$/;

function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function canonicalAddress(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
    return null;
  }
  return `0x${value.slice(2).toLowerCase().padStart(64, "0")}`;
}

function sameAddress(left, right) {
  const normalizedLeft = canonicalAddress(left);
  return normalizedLeft != null && normalizedLeft === canonicalAddress(right);
}

function decimal(value) {
  const text = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : value;
  return typeof text === "string" && /^(0|[1-9][0-9]*)$/.test(text)
    ? text
    : null;
}

function validDate(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stable(value[key])]),
  );
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function requireEqual(violations, path, actual, expected) {
  if (actual !== expected) {
    violations.push(`${path} must equal ${expected}`);
  }
}

function requireAddress(violations, path, actual, expected) {
  if (!sameAddress(actual, expected)) {
    violations.push(`${path} must match ${expected}`);
  }
}

function requireHash(violations, path, value) {
  if (typeof value !== "string" || !SHA256.test(value)) {
    violations.push(`${path} must be a lowercase SHA-256 digest`);
  }
}

function checkEvidenceIdentity(
  violations,
  path,
  evidence,
  expected,
  { requireConfigHash = true } = {},
) {
  if (!isObject(evidence)) {
    violations.push(`${path} must be an object`);
    return;
  }
  requireEqual(violations, `${path}.network`, evidence.network, "devnet");
  requireEqual(
    violations,
    `${path}.chainId`,
    decimal(evidence.chainId),
    expected.chainId,
  );
  requireEqual(
    violations,
    `${path}.gitCommit`,
    evidence.gitCommit,
    expected.gitCommit,
  );
  requireAddress(
    violations,
    `${path}.moduleAddress`,
    evidence.moduleAddress,
    expected.moduleAddress,
  );
  requireAddress(
    violations,
    `${path}.controllerAddress`,
    evidence.controllerAddress,
    expected.controllerAddress,
  );
  requireEqual(
    violations,
    `${path}.sourceBundleSha256`,
    evidence.sourceBundleSha256,
    expected.sourceBundleSha256,
  );
  if (requireConfigHash) {
    requireEqual(
      violations,
      `${path}.canaryConfigSha256`,
      evidence.canaryConfigSha256,
      expected.canaryConfigSha256,
    );
  }
  requireEqual(violations, `${path}.passed`, evidence.passed, true);
  requireEqual(
    violations,
    `${path}.creationEnabledAtEnd`,
    evidence.creationEnabledAtEnd,
    false,
  );
}

function checkBooleanChecks(violations, path, checks, required) {
  if (!isObject(checks)) {
    violations.push(`${path} must be an object`);
    return;
  }
  for (const name of required) {
    if (checks[name] !== true) {
      violations.push(`${path}.${name} must equal true`);
    }
  }
}

function checkTransactions(violations, path, transactions, required) {
  if (!Array.isArray(transactions)) {
    violations.push(`${path} must be an array`);
    return;
  }
  const scenarios = new Set();
  const hashes = new Set();
  for (const [index, transaction] of transactions.entries()) {
    if (!isObject(transaction)) {
      violations.push(`${path}[${index}] must be an object`);
      continue;
    }
    if (typeof transaction.scenario !== "string") {
      violations.push(`${path}[${index}].scenario must be a string`);
    } else if (scenarios.has(transaction.scenario)) {
      violations.push(`${path} contains duplicate scenario ${transaction.scenario}`);
    } else {
      scenarios.add(transaction.scenario);
    }
    if (
      typeof transaction.transactionHash !== "string"
      || !TRANSACTION_HASH.test(transaction.transactionHash)
    ) {
      violations.push(
        `${path}[${index}].transactionHash must be a lowercase Aptos transaction hash`,
      );
    } else if (hashes.has(transaction.transactionHash)) {
      violations.push(`${path} contains a duplicate transaction hash`);
    } else {
      hashes.add(transaction.transactionHash);
    }
  }
  for (const scenario of required) {
    if (!scenarios.has(scenario)) {
      violations.push(`${path} is missing scenario ${scenario}`);
    }
  }
}

function checkApproval(violations, path, approval) {
  if (!isObject(approval)) {
    violations.push(`${path} must be an object`);
    return;
  }
  if (
    typeof approval.name !== "string"
    || approval.name.trim() === ""
    || /pending/i.test(approval.name)
  ) {
    violations.push(`${path}.name must identify the approver`);
  }
  requireEqual(violations, `${path}.decision`, approval.decision, "approved");
  if (!validDate(approval.approvedAt)) {
    violations.push(`${path}.approvedAt must be an ISO-8601 timestamp`);
  }
}

export function inspectMemeV2ReleaseAcceptance(input) {
  const {
    record,
    auditManifest,
    auditAttestation,
    auditFindings,
    canaryConfig,
    canaryConfigBytes,
    canaryDeployment,
    canaryEvidence,
    recoveryEvidence,
    gasReport,
    artifactDigests = {},
  } = input;
  const violations = [];
  if (!isObject(record)) {
    return {
      pass: false,
      violations: ["record must be a JSON object"],
      acceptanceDigestSha256: null,
    };
  }

  requireEqual(violations, "record.schemaVersion", record.schemaVersion, 1);
  requireEqual(violations, "record.status", record.status, "approved");
  requireEqual(violations, "record.network", record.network, "devnet");
  const chainId = decimal(record.chainId);
  if (chainId == null) violations.push("record.chainId must be a decimal integer");
  if (chainId != null && chainId !== "243") {
    violations.push("record.chainId must equal Aptos Devnet chain ID 243");
  }
  if (
    typeof record.releaseId !== "string"
    || record.releaseId.trim() === ""
    || /pending/i.test(record.releaseId)
  ) {
    violations.push("record.releaseId must be finalized");
  }
  if (typeof record.gitCommit !== "string" || !GIT_COMMIT.test(record.gitCommit)) {
    violations.push("record.gitCommit must be a lowercase 40-character Git commit");
  }
  if (canonicalAddress(record.moduleAddress) == null) {
    violations.push("record.moduleAddress must be an Aptos address");
  }
  if (canonicalAddress(record.controllerAddress) == null) {
    violations.push("record.controllerAddress must be an Aptos address");
  }
  requireHash(
    violations,
    "record.sourceBundleSha256",
    record.sourceBundleSha256,
  );
  requireHash(
    violations,
    "record.canaryConfigSha256",
    record.canaryConfigSha256,
  );

  for (const name of REQUIRED_ARTIFACTS) {
    requireHash(
      violations,
      `artifactDigests.${name}`,
      artifactDigests[name],
    );
  }

  if (!isObject(auditManifest)) {
    violations.push("auditManifest must be an object");
  } else {
    requireEqual(
      violations,
      "auditManifest.gitCommit",
      auditManifest.gitCommit,
      record.gitCommit,
    );
    requireEqual(
      violations,
      "auditManifest.scopeDirty",
      auditManifest.scopeDirty,
      false,
    );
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
      "auditManifest.threatModel.modelId",
      auditManifest.threatModel?.modelId,
      "meme-v2-threat-model-v1",
    );
    requireEqual(
      violations,
      "auditManifest.threatModel.status",
      auditManifest.threatModel?.status,
      "pass",
    );
    requireHash(
      violations,
      "auditManifest.threatModel.modelSha256",
      auditManifest.threatModel?.modelSha256,
    );
    requireEqual(
      violations,
      "auditManifest.scope.sourceBundleSha256",
      auditManifest.scope?.sourceBundleSha256,
      record.sourceBundleSha256,
    );
  }

  if (!isObject(auditAttestation)) {
    violations.push("auditAttestation must be an object");
  } else {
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
      record.sourceBundleSha256,
    );
    requireEqual(
      violations,
      "auditAttestation.threatModelSha256",
      auditAttestation.threatModelSha256,
      auditManifest?.threatModel?.modelSha256,
    );
    requireHash(
      violations,
      "auditAttestation.reportSha256",
      auditAttestation.reportSha256,
    );
    requireEqual(
      violations,
      "auditAttestation.findingsRegisterSha256",
      auditAttestation.findingsRegisterSha256,
      artifactDigests.auditFindings,
    );
    if (
      typeof auditAttestation.auditor !== "string"
      || auditAttestation.auditor.trim() === ""
      || /pending/i.test(auditAttestation.auditor)
    ) {
      violations.push("auditAttestation.auditor must identify the independent auditor");
    }
    if (!validDate(auditAttestation.signedAt)) {
      violations.push("auditAttestation.signedAt must be an ISO-8601 timestamp");
    }
  }

  const findingsInspection = inspectMemeV2AuditFindings(auditFindings, {
    sourceBundleSha256: record.sourceBundleSha256,
    auditReportSha256: auditAttestation?.reportSha256,
  });
  violations.push(
    ...findingsInspection.violations.map((violation) =>
      `audit findings: ${violation}`),
  );

  const canaryInspection = inspectMemeV2CanaryConfig(canaryConfig);
  if (!canaryInspection.pass) {
    violations.push(
      ...canaryInspection.violations.map((violation) => `canaryConfig: ${violation}`),
    );
  }
  const canaryConfigSha256 = Buffer.isBuffer(canaryConfigBytes)
    ? sha256(canaryConfigBytes)
    : null;
  if (canaryConfigSha256 == null) {
    violations.push("canaryConfigBytes must be provided");
  } else {
    requireEqual(
      violations,
      "canary config SHA-256",
      canaryConfigSha256,
      record.canaryConfigSha256,
    );
  }

  if (!isObject(canaryDeployment)) {
    violations.push("canaryDeployment must be an object");
  } else {
    requireEqual(
      violations,
      "canaryDeployment.network",
      canaryDeployment.network,
      "devnet",
    );
    requireEqual(
      violations,
      "canaryDeployment.chainId",
      decimal(canaryDeployment.chainId),
      chainId,
    );
    requireEqual(
      violations,
      "canaryDeployment.deploymentMode",
      canaryDeployment.deploymentMode,
      "devnet-canary",
    );
    requireEqual(
      violations,
      "canaryDeployment.canaryPolicy",
      canaryDeployment.canaryPolicy,
      "devnet-canary-v1",
    );
    requireEqual(
      violations,
      "canaryDeployment.canaryConfigSha256",
      canaryDeployment.canaryConfigSha256,
      record.canaryConfigSha256,
    );
    requireEqual(
      violations,
      "canaryDeployment.creationEnabled",
      canaryDeployment.creationEnabled,
      false,
    );
    for (const field of ["moduleAddress", "clobAddress", "memeAddress"]) {
      requireAddress(
        violations,
        `canaryDeployment.${field}`,
        canaryDeployment[field],
        record.moduleAddress,
      );
    }
    requireAddress(
      violations,
      "canaryDeployment.controllerAddress",
      canaryDeployment.controllerAddress,
      record.controllerAddress,
    );
  }

  const expectedIdentity = {
    chainId,
    gitCommit: record.gitCommit,
    moduleAddress: record.moduleAddress,
    controllerAddress: record.controllerAddress,
    sourceBundleSha256: record.sourceBundleSha256,
    canaryConfigSha256: record.canaryConfigSha256,
  };
  checkEvidenceIdentity(
    violations,
    "canaryEvidence",
    canaryEvidence,
    expectedIdentity,
  );
  requireEqual(
    violations,
    "canaryEvidence.verifiedTransactions",
    canaryEvidence?.verifiedTransactions,
    true,
  );
  requireEqual(
    violations,
    "canaryEvidence.adapterAuthorizedAtEnd",
    canaryEvidence?.adapterAuthorizedAtEnd,
    true,
  );
  requireEqual(
    violations,
    "canaryEvidence.violations.length",
    Array.isArray(canaryEvidence?.violations)
      ? canaryEvidence.violations.length
      : null,
    0,
  );
  requireEqual(
    violations,
    "canaryEvidence.auditManifestSha256",
    canaryEvidence?.auditManifestSha256,
    artifactDigests.auditManifest,
  );
  requireEqual(
    violations,
    "canaryEvidence.auditAttestationSha256",
    canaryEvidence?.auditAttestationSha256,
    artifactDigests.auditAttestation,
  );
  requireEqual(
    violations,
    "canaryEvidence.findingsRegisterSha256",
    canaryEvidence?.findingsRegisterSha256,
    artifactDigests.auditFindings,
  );
  checkBooleanChecks(
    violations,
    "canaryEvidence.checks",
    canaryEvidence?.checks,
    REQUIRED_CANARY_CHECKS,
  );
  checkTransactions(
    violations,
    "canaryEvidence.transactions",
    canaryEvidence?.transactions,
    REQUIRED_CANARY_TRANSACTIONS,
  );

  checkEvidenceIdentity(
    violations,
    "recoveryEvidence",
    recoveryEvidence,
    expectedIdentity,
  );
  requireEqual(
    violations,
    "recoveryEvidence.violations.length",
    Array.isArray(recoveryEvidence?.violations)
      ? recoveryEvidence.violations.length
      : null,
    0,
  );
  checkBooleanChecks(
    violations,
    "recoveryEvidence.checks",
    recoveryEvidence?.checks,
    REQUIRED_RECOVERY_CHECKS,
  );
  checkTransactions(
    violations,
    "recoveryEvidence.transactions",
    recoveryEvidence?.transactions,
    REQUIRED_RECOVERY_TRANSACTIONS,
  );

  if (!isObject(gasReport)) {
    violations.push("gasReport must be an object");
  } else {
    requireEqual(violations, "gasReport.network", gasReport.network, "devnet");
    requireEqual(
      violations,
      "gasReport.chainId",
      decimal(gasReport.chainId),
      chainId,
    );
    requireAddress(
      violations,
      "gasReport.moduleAddress",
      gasReport.moduleAddress,
      record.moduleAddress,
    );
    const gasTransactions = Array.isArray(gasReport.transactions)
      ? gasReport.transactions
      : [];
    checkTransactions(
      violations,
      "gasReport.transactions",
      gasTransactions,
      REQUIRED_GAS_SCENARIOS,
    );
    const scenarios = new Map(
      gasTransactions.map((transaction) => [transaction.scenario, transaction]),
    );
    for (const [index, transaction] of gasTransactions.entries()) {
      const gasUsed = decimal(transaction.gasUsed);
      const maxGasAmount = decimal(transaction.maxGasAmount);
      const headroomBps = decimal(transaction.headroomBps);
      if (gasUsed == null || gasUsed === "0") {
        violations.push(
          `gasReport.transactions[${index}].gasUsed must be a positive decimal integer`,
        );
      }
      if (
        maxGasAmount == null
        || gasUsed == null
        || BigInt(maxGasAmount) < BigInt(gasUsed)
      ) {
        violations.push(
          `gasReport.transactions[${index}].maxGasAmount must cover gasUsed`,
        );
      }
      if (headroomBps == null || BigInt(headroomBps) > 10_000n) {
        violations.push(
          `gasReport.transactions[${index}].headroomBps must be between 0 and 10000`,
        );
      }
    }
    const automatic = scenarios.get("automatic_graduation");
    const headroom = decimal(automatic?.headroomBps);
    if (headroom == null || BigInt(headroom) < 3_000n) {
      violations.push(
        "gasReport automatic_graduation must retain at least 3000 bps headroom",
      );
    }
  }

  if (!isObject(record.findings)) {
    violations.push("record.findings must be an object");
  } else {
    for (const name of ["openP0", "openP1", "openAcceptedP2"]) {
      if (record.findings[name] !== 0) {
        violations.push(`record.findings.${name} must equal 0`);
      }
      if (record.findings[name] !== findingsInspection.counts[name]) {
        violations.push(
          `record.findings.${name} must match the audit findings register`,
        );
      }
    }
  }
  if (!isObject(record.approvals)) {
    violations.push("record.approvals must be an object");
  } else {
    for (const role of REQUIRED_APPROVALS) {
      checkApproval(violations, `record.approvals.${role}`, record.approvals[role]);
    }
  }

  const acceptanceFacts = {
    schemaVersion: 1,
    releaseId: record.releaseId,
    network: record.network,
    chainId,
    gitCommit: record.gitCommit,
    moduleAddress: canonicalAddress(record.moduleAddress),
    controllerAddress: canonicalAddress(record.controllerAddress),
    sourceBundleSha256: record.sourceBundleSha256,
    canaryConfigSha256: record.canaryConfigSha256,
    status: record.status,
    findings: stable(record.findings),
    approvals: stable(record.approvals),
    artifactDigests: stable(artifactDigests),
  };
  const candidateDigestSha256 = sha256(
    JSON.stringify(stable(acceptanceFacts)),
  );
  return {
    pass: violations.length === 0,
    violations,
    acceptanceDigestSha256:
      violations.length === 0 ? candidateDigestSha256 : null,
    facts: acceptanceFacts,
  };
}

export function assertMemeV2ReleaseAcceptance(input) {
  const report = inspectMemeV2ReleaseAcceptance(input);
  if (!report.pass) {
    throw new Error(
      `Meme V2 release acceptance failed: ${report.violations.join("; ")}`,
    );
  }
  return report;
}
