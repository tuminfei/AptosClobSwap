import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  inspectMemeV2ReleaseAcceptance,
} from "../src/meme-v2-release-acceptance.js";

const ARTIFACT_NAMES = Object.freeze([
  "auditManifest",
  "auditAttestation",
  "auditFindings",
  "canaryConfig",
  "canaryDeployment",
  "canaryEvidence",
  "recoveryEvidence",
  "gasReport",
]);

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--record") {
      options.recordPath = take(argv, index, option);
      index += 1;
    } else if (option === "--output") {
      options.outputPath = take(argv, index, option);
      index += 1;
    } else if (option === "--json") {
      options.json = true;
    } else if (option === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${option}`);
    }
  }
  return options;
}

function help() {
  console.log(`Usage: node scripts/check-meme-v2-release.js --record <json> [options]

Required:
  --record <path>   Final release record referencing every evidence artifact

Optional:
  --output <path>   Write the machine-readable acceptance report
  --json            Print the complete report
  --help            Show this help

The command is offline and fail-closed. It binds the clean Move audit manifest,
independent audit attestation, Devnet canary deployment/evidence, recovery
evidence, Gas report, findings, and human approvals into one SHA-256 digest.`);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function loadJson(filePath) {
  const bytes = await readFile(filePath);
  return {
    bytes,
    value: JSON.parse(bytes.toString("utf8")),
  };
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  if (!options.recordPath) throw new Error("--record is required");

  const recordPath = path.resolve(options.recordPath);
  const { value: record } = await loadJson(recordPath);
  if (record?.artifacts == null || typeof record.artifacts !== "object") {
    throw new Error("record.artifacts must reference every evidence file");
  }
  const baseDir = path.dirname(recordPath);
  const artifacts = {};
  const artifactDigests = {};
  const artifactPaths = {};
  const artifactBytes = {};
  for (const name of ARTIFACT_NAMES) {
    const configuredPath = record.artifacts[name];
    if (
      typeof configuredPath !== "string"
      || configuredPath.trim() === ""
      || /pending/i.test(configuredPath)
    ) {
      throw new Error(`record.artifacts.${name} must be a finalized path`);
    }
    const absolutePath = path.resolve(baseDir, configuredPath);
    const loaded = await loadJson(absolutePath);
    artifacts[name] = loaded.value;
    artifactBytes[name] = loaded.bytes;
    artifactDigests[name] = sha256(loaded.bytes);
    artifactPaths[name] = path.relative(baseDir, absolutePath)
      .replaceAll(path.sep, "/");
  }

  const acceptance = inspectMemeV2ReleaseAcceptance({
    record,
    auditManifest: artifacts.auditManifest,
    auditAttestation: artifacts.auditAttestation,
    auditFindings: artifacts.auditFindings,
    canaryConfig: artifacts.canaryConfig,
    canaryConfigBytes: artifactBytes.canaryConfig,
    canaryDeployment: artifacts.canaryDeployment,
    canaryEvidence: artifacts.canaryEvidence,
    recoveryEvidence: artifacts.recoveryEvidence,
    gasReport: artifacts.gasReport,
    artifactDigests,
  });
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    releaseRecord: recordPath,
    artifactPaths,
    ...acceptance,
  };

  if (options.outputPath) {
    const outputPath = path.resolve(options.outputPath);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Meme V2 release ID: ${record.releaseId ?? "invalid"}`);
    console.log(
      `Acceptance digest: ${report.acceptanceDigestSha256 ?? "not issued"}`,
    );
    console.log(`Artifacts checked: ${ARTIFACT_NAMES.length}`);
    console.log(`Result: ${report.pass ? "PASS" : "BLOCKED"}`);
    for (const violation of report.violations) {
      console.log(`  BLOCK ${violation}`);
    }
    if (options.outputPath) {
      console.log(`Report: ${path.resolve(options.outputPath)}`);
    }
  }
  if (!report.pass) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Meme V2 release acceptance failed: ${error.message}`);
  process.exitCode = 2;
});
