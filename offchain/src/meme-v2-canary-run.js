import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  REQUIRED_CANARY_TRANSACTIONS,
} from "./meme-v2-release-acceptance.js";

const SHA256 = /^[0-9a-f]{64}$/;
const GIT_COMMIT = /^[0-9a-f]{40}$/;

export const CANARY_RUN_OBSERVATIONS = Object.freeze([
  "preGraduationTransferRejected",
  "deadlineRejected",
  "slippageRejected",
  "adapterRevocationRejectedGraduation",
  "indexRebuildReconciled",
]);

function sha256(bytes) {
  return Buffer.isBuffer(bytes)
    ? createHash("sha256").update(bytes).digest("hex")
    : null;
}

function actorSetSha256(actors) {
  return createHash("sha256").update(JSON.stringify(actors)).digest("hex");
}

function canonicalAddress(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
    return null;
  }
  return `0x${value.slice(2).toLowerCase().padStart(64, "0")}`;
}

function requireEqual(violations, field, actual, expected) {
  if (actual !== expected) violations.push(`${field} must equal ${expected}`);
}

function requireSha256(violations, field, value) {
  if (typeof value !== "string" || !SHA256.test(value)) {
    violations.push(`${field} must be a lowercase SHA-256 digest`);
  }
}

function requireAddress(violations, field, actual, expected) {
  const normalized = canonicalAddress(actual);
  if (normalized == null || (expected != null && normalized !== expected)) {
    violations.push(
      expected == null
        ? `${field} must be an Aptos address`
        : `${field} must match ${expected}`,
    );
  }
}

function validateDeployment(violations, deployment, admission) {
  requireEqual(violations, "deployment.network", deployment?.network, "devnet");
  requireEqual(violations, "deployment.chainId", String(deployment?.chainId), "243");
  requireEqual(
    violations,
    "deployment.deploymentMode",
    deployment?.deploymentMode,
    "devnet-canary",
  );
  requireEqual(
    violations,
    "deployment.canaryPolicy",
    deployment?.canaryPolicy,
    admission?.canaryPolicy,
  );
  requireEqual(
    violations,
    "deployment.canaryConfigSha256",
    deployment?.canaryConfigSha256,
    admission?.canaryConfigSha256,
  );
  requireEqual(
    violations,
    "deployment.templateId",
    String(deployment?.templateId),
    String(admission?.templateId),
  );
  requireEqual(
    violations,
    "deployment.creationEnabled",
    deployment?.creationEnabled,
    false,
  );
  const moduleAddress = canonicalAddress(deployment?.moduleAddress);
  requireAddress(violations, "deployment.moduleAddress", deployment?.moduleAddress);
  requireAddress(
    violations,
    "deployment.clobAddress",
    deployment?.clobAddress,
    moduleAddress,
  );
  requireAddress(
    violations,
    "deployment.memeAddress",
    deployment?.memeAddress,
    moduleAddress,
  );
  requireAddress(
    violations,
    "deployment.controllerAddress",
    deployment?.controllerAddress,
  );
  if (!/^(0|[1-9][0-9]*)$/.test(String(deployment?.ledgerVersion ?? ""))) {
    violations.push("deployment.ledgerVersion must be a decimal integer");
  }
}

function normalizeActors(violations, actors) {
  if (!Array.isArray(actors)) {
    violations.push("actors must be an array");
    return [];
  }
  const normalized = actors.map(canonicalAddress);
  if (normalized.some((address) => address == null)) {
    violations.push("actors must contain only Aptos addresses");
  }
  const valid = normalized.filter(Boolean);
  if (valid.length < 2 || new Set(valid).size !== valid.length) {
    violations.push("actors must contain at least two unique Aptos addresses");
  }
  return valid;
}

export function buildMemeV2CanaryRun({
  admission,
  deployment,
  actors,
  preparedAt,
}) {
  const violations = [];
  requireEqual(violations, "admission.pass", admission?.pass, true);
  requireSha256(
    violations,
    "admission.sourceBundleSha256",
    admission?.sourceBundleSha256,
  );
  requireSha256(
    violations,
    "admission.auditManifestSha256",
    admission?.auditManifestSha256,
  );
  requireSha256(
    violations,
    "admission.auditAttestationSha256",
    admission?.auditAttestationSha256,
  );
  requireSha256(
    violations,
    "admission.findingsRegisterSha256",
    admission?.findingsRegisterSha256,
  );
  requireSha256(
    violations,
    "admission.canaryConfigSha256",
    admission?.canaryConfigSha256,
  );
  if (
    typeof admission?.auditedGitCommit !== "string"
    || !GIT_COMMIT.test(admission.auditedGitCommit)
  ) {
    violations.push("admission.auditedGitCommit must be a lowercase Git commit");
  }
  if (
    typeof preparedAt !== "string"
    || Number.isNaN(Date.parse(preparedAt))
  ) {
    violations.push("preparedAt must be an ISO-8601 timestamp");
  }
  validateDeployment(violations, deployment, admission);
  const normalizedActors = normalizeActors(violations, actors);

  if (violations.length > 0) {
    return { pass: false, violations, run: null };
  }
  const moduleAddress = canonicalAddress(deployment.moduleAddress);
  const controllerAddress = canonicalAddress(deployment.controllerAddress);
  return {
    pass: true,
    violations: [],
    run: {
      schemaVersion: 2,
      bindings: {
        network: "devnet",
        chainId: "243",
        moduleAddress,
        controllerAddress,
        deploymentLedgerVersion: String(deployment.ledgerVersion),
        canaryPolicy: admission.canaryPolicy,
        templateId: String(admission.templateId),
        auditedGitCommit: admission.auditedGitCommit,
        sourceBundleSha256: admission.sourceBundleSha256,
        auditManifestSha256: admission.auditManifestSha256,
        auditAttestationSha256: admission.auditAttestationSha256,
        findingsRegisterSha256: admission.findingsRegisterSha256,
        canaryConfigSha256: admission.canaryConfigSha256,
        actorSetSha256: actorSetSha256(normalizedActors),
      },
      gitCommit: admission.auditedGitCommit,
      preparedAt,
      startedAt: "PENDING",
      endedAt: "PENDING",
      actors: normalizedActors,
      observations: Object.fromEntries(
        CANARY_RUN_OBSERVATIONS.map((name) => [name, {
          passed: false,
          evidence: "PENDING",
          reviewedBy: "PENDING",
        }]),
      ),
      transactions: REQUIRED_CANARY_TRANSACTIONS.map((scenario) => ({
        scenario,
        transactionHash: "0xPENDING",
      })),
    },
  };
}

export function inspectMemeV2CanaryRunBindings({
  run,
  deployment,
  auditManifest,
  auditManifestBytes,
  canaryConfigBytes,
}) {
  const violations = [];
  requireEqual(violations, "run.schemaVersion", run?.schemaVersion, 2);
  requireEqual(violations, "run.gitCommit", run?.gitCommit, auditManifest?.gitCommit);
  if (
    typeof run?.preparedAt !== "string"
    || Number.isNaN(Date.parse(run.preparedAt))
  ) {
    violations.push("run.preparedAt must be an ISO-8601 timestamp");
  }
  const normalizedActors = normalizeActors(violations, run?.actors);
  const bindings = run?.bindings;
  requireEqual(violations, "run.bindings.network", bindings?.network, "devnet");
  requireEqual(violations, "run.bindings.chainId", bindings?.chainId, "243");
  requireAddress(
    violations,
    "run.bindings.moduleAddress",
    bindings?.moduleAddress,
    canonicalAddress(deployment?.moduleAddress),
  );
  requireAddress(
    violations,
    "run.bindings.controllerAddress",
    bindings?.controllerAddress,
    canonicalAddress(deployment?.controllerAddress),
  );
  requireEqual(
    violations,
    "run.bindings.deploymentLedgerVersion",
    bindings?.deploymentLedgerVersion,
    String(deployment?.ledgerVersion),
  );
  requireEqual(
    violations,
    "run.bindings.canaryPolicy",
    bindings?.canaryPolicy,
    deployment?.canaryPolicy,
  );
  requireEqual(
    violations,
    "run.bindings.templateId",
    bindings?.templateId,
    String(deployment?.templateId),
  );
  requireEqual(
    violations,
    "run.bindings.auditedGitCommit",
    bindings?.auditedGitCommit,
    auditManifest?.gitCommit,
  );
  requireEqual(
    violations,
    "run.bindings.sourceBundleSha256",
    bindings?.sourceBundleSha256,
    auditManifest?.scope?.sourceBundleSha256,
  );
  requireEqual(
    violations,
    "run.bindings.auditManifestSha256",
    bindings?.auditManifestSha256,
    sha256(auditManifestBytes),
  );
  requireSha256(
    violations,
    "run.bindings.auditAttestationSha256",
    bindings?.auditAttestationSha256,
  );
  requireSha256(
    violations,
    "run.bindings.findingsRegisterSha256",
    bindings?.findingsRegisterSha256,
  );
  requireEqual(
    violations,
    "run.bindings.canaryConfigSha256",
    bindings?.canaryConfigSha256,
    sha256(canaryConfigBytes),
  );
  requireEqual(
    violations,
    "run.bindings.canaryConfigSha256",
    bindings?.canaryConfigSha256,
    deployment?.canaryConfigSha256,
  );
  requireEqual(
    violations,
    "run.bindings.actorSetSha256",
    bindings?.actorSetSha256,
    actorSetSha256(normalizedActors),
  );
  return { pass: violations.length === 0, violations };
}

export async function writeNewMemeV2CanaryRun(filePath, run) {
  const absolutePath = path.resolve(filePath);
  await mkdir(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
  await writeFile(absolutePath, `${JSON.stringify(run, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  return absolutePath;
}
