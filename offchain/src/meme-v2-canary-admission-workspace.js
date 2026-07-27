import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  findMemeV2AuditHandoff,
} from "./meme-v2-audit-handoff.js";
import {
  inspectMemeV2CanaryAdmission,
} from "./meme-v2-canary-admission.js";

function git(projectDir, args) {
  return execFileSync("git", args, {
    cwd: projectDir,
    encoding: "utf8",
  }).trim();
}

function gitScopeMatches(projectDir, commit) {
  const result = spawnSync("git", [
    "diff",
    "--quiet",
    commit,
    "--",
    "Move.toml",
    "sources",
  ], {
    cwd: projectDir,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(result.stderr.trim() || "unable to compare audited Move scope");
  }
  return result.status === 0;
}

async function loadJson(filePath) {
  const bytes = await readFile(filePath);
  return { bytes, value: JSON.parse(bytes.toString("utf8")) };
}

export async function inspectMemeV2CanaryAdmissionWorkspace(options) {
  const projectDir = path.resolve(options.projectDir);
  const auditManifestPath = options.auditManifestPath
    ?? path.join(projectDir, ".audit/meme-v2-security-manifest.json");
  const auditAttestationPath = options.auditAttestationPath
    ?? path.join(projectDir, ".release/meme-v2-audit-attestation.json");
  const auditFindingsPath = options.auditFindingsPath
    ?? path.join(projectDir, ".release/meme-v2-audit-findings.json");
  const auditHandoffRoot = options.auditHandoffRoot
    ?? path.join(projectDir, ".audit/handoff");
  if (!options.canaryConfigPath) {
    throw new Error("canaryConfigPath is required");
  }
  const [
    auditManifest,
    auditAttestation,
    auditFindings,
    canaryConfig,
  ] = await Promise.all([
    loadJson(auditManifestPath),
    loadJson(auditAttestationPath),
    loadJson(auditFindingsPath),
    loadJson(options.canaryConfigPath),
  ]);
  const auditManifestSha256 = createHash("sha256")
    .update(auditManifest.bytes)
    .digest("hex");
  const handoff = await findMemeV2AuditHandoff({
    handoffRoot: auditHandoffRoot,
    sourceBundleSha256: auditManifest.value?.scope?.sourceBundleSha256,
    auditManifestSha256,
  });
  return inspectMemeV2CanaryAdmission({
    auditManifest: auditManifest.value,
    auditManifestBytes: auditManifest.bytes,
    auditAttestation: auditAttestation.value,
    auditAttestationBytes: auditAttestation.bytes,
    auditFindings: auditFindings.value,
    auditFindingsBytes: auditFindings.bytes,
    canaryConfig: canaryConfig.value,
    canaryConfigBytes: canaryConfig.bytes,
    handoff,
    currentGitCommit: git(projectDir, ["rev-parse", "HEAD"]),
    moveScopeDirty: git(projectDir, [
      "status",
      "--porcelain",
      "--",
      "Move.toml",
      "sources",
    ]) !== "",
    moveScopeMatchesAuditCommit: gitScopeMatches(
      projectDir,
      auditManifest.value?.gitCommit,
    ),
  });
}
