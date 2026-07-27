import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMemeV2ReadinessReport,
  containsMemeV2Placeholder,
} from "../src/meme-v2-readiness.js";
import {
  assertMemeV2CanaryConfig,
} from "../src/meme-v2-canary.js";
import {
  assertMemeV2ThreatModel,
} from "../src/meme-v2-threat-model.js";
import {
  assertMemeV2AuditFindings,
} from "../src/meme-v2-audit-findings.js";
import {
  findMemeV2AuditHandoff,
} from "../src/meme-v2-audit-handoff.js";

const defaultProjectDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const localArtifacts = Object.freeze({
  economics: "docs/evidence/meme-v2-economics-v1.json",
  threatModel: "docs/evidence/meme-v2-threat-model-v1.json",
  canaryConfig: "config/meme-v2.devnet-canary.json",
  devnetTarget: "docs/evidence/meme-v2-devnet-target-readiness.json",
  localnetGas: "docs/evidence/meme-v2-gas-localnet.json",
  localnetRecovery: "docs/evidence/meme-v2-recovery-localnet.json",
  auditManifest: ".audit/meme-v2-security-manifest.json",
  auditHandoff: ".audit/handoff",
});

const externalArtifacts = Object.freeze({
  auditAttestation: ".release/meme-v2-audit-attestation.json",
  auditFindings: ".release/meme-v2-audit-findings.json",
  canaryDeployment: ".release/meme-v2-deployment.json",
  canaryEvidence: ".release/meme-v2-devnet-canary-evidence.json",
  recoveryEvidence: ".release/meme-v2-devnet-recovery-evidence.json",
  devnetGas: ".release/meme-v2-devnet-gas-report.json",
  releaseRecord: ".release/release-record.json",
});

const labels = Object.freeze({
  economics: "Economic model",
  threatModel: "Threat model",
  canaryConfig: "Restricted canary config",
  devnetTarget: "Devnet target snapshot",
  localnetGas: "Localnet Gas rehearsal",
  localnetRecovery: "Localnet recovery rehearsal",
  auditManifest: "Clean Move audit manifest",
  auditHandoff: "Verified frozen audit handoff",
  auditAttestation: "MV2-904 independent audit attestation",
  auditFindings: "MV2-905 closed audit findings",
  canaryDeployment: "MV2-906 Devnet canary deployment",
  canaryEvidence: "MV2-906 Devnet canary evidence",
  recoveryEvidence: "MV2-907 Devnet recovery evidence",
  devnetGas: "MV2-906 Devnet Gas evidence",
  releaseRecord: "MV2-908 approved release record",
});

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = {
    allowBlocked: false,
    json: false,
    projectDir: defaultProjectDir,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--project-dir") {
      options.projectDir = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--allow-blocked") {
      options.allowBlocked = true;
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
  console.log(`Usage: node scripts/check-meme-v2-readiness.js [options]

Options:
  --project-dir <path>  Aptos CLOB Swap project directory
  --allow-blocked       Exit zero while still reporting external blockers
  --json                Print the complete machine-readable report
  --help                Show this help

This offline command validates local release preparation and inventories the
independent audit and Devnet evidence still required by MV2-904 through MV2-908.
It does not read private keys, submit transactions, sign approvals, or replace
the final check:meme-v2-release acceptance gate.`);
}

function assertEconomics(value) {
  if (value?.passed !== true) throw new Error("economic report did not pass");
  if (!Array.isArray(value.checks) || value.checks.some((check) => check.pass !== true)) {
    throw new Error("economic report contains a failed or missing check");
  }
}

function assertLocalnetGas(value) {
  if (value?.network !== "local") throw new Error("Gas rehearsal is not Localnet");
  if (!Array.isArray(value.transactions) || value.transactions.length < 6) {
    throw new Error("Gas rehearsal must contain all six transaction scenarios");
  }
  const invalid = value.transactions.find((transaction) =>
    !/^0x[0-9a-f]{64}$/i.test(String(transaction.transactionHash ?? ""))
    || !/^(0|[1-9][0-9]*)$/.test(String(transaction.gasUsed ?? "")));
  if (invalid) throw new Error(`invalid Gas transaction: ${invalid.scenario ?? "unknown"}`);
}

function assertDevnetTarget(value) {
  if (value?.network !== "devnet" || value?.passed !== true) {
    throw new Error("Devnet target snapshot did not pass");
  }
  if (!Array.isArray(value.checks) || value.checks.some((check) => check.pass !== true)) {
    throw new Error("Devnet target snapshot contains a failed or missing check");
  }
  if (value?.target?.upgradePolicy?.name !== "compatible") {
    throw new Error("Devnet target upgrade policy is not compatible");
  }
}

function assertLocalnetRecovery(value) {
  if (value?.network !== "local") {
    throw new Error("recovery rehearsal is not Localnet");
  }
  const required = [
    "containedReconciliation",
    "coldProjectionRebuild",
    "finalReconciliation",
    "launchRecoveryDrill",
  ];
  const failed = required.find((name) => value?.[name]?.passed !== true);
  if (failed) throw new Error(`recovery rehearsal did not pass ${failed}`);
}

function assertAuditManifest(value) {
  if (value?.scopeDirty !== false) throw new Error("audit scope is dirty");
  if (value?.releaseEligible !== true) {
    throw new Error("audit manifest is not release eligible");
  }
  if (!/^[0-9a-f]{64}$/.test(String(value?.scope?.sourceBundleSha256 ?? ""))) {
    throw new Error("audit source bundle SHA-256 is invalid");
  }
  if (value?.automatedGates?.sensitiveMoveCallers?.status !== "pass") {
    throw new Error("sensitive Move caller gate did not pass");
  }
  if (value?.threatModel?.status !== "pass") {
    throw new Error("audit manifest threat model gate did not pass");
  }
}

const validators = Object.freeze({
  economics: assertEconomics,
  threatModel: assertMemeV2ThreatModel,
  canaryConfig: assertMemeV2CanaryConfig,
  devnetTarget: assertDevnetTarget,
  localnetGas: assertLocalnetGas,
  localnetRecovery: assertLocalnetRecovery,
  auditManifest: assertAuditManifest,
});

async function loadJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function artifactError(error) {
  return error?.code === "ENOENT" ? "artifact is missing" : error.message;
}

async function inspectLocal(projectDir, id, relativePath) {
  const artifactPath = path.resolve(projectDir, relativePath);
  try {
    if (id === "auditHandoff") {
      const auditManifestBytes = await readFile(
        path.resolve(projectDir, localArtifacts.auditManifest),
      );
      const auditManifest = JSON.parse(auditManifestBytes.toString("utf8"));
      const handoff = await findMemeV2AuditHandoff({
        handoffRoot: artifactPath,
        sourceBundleSha256: auditManifest?.scope?.sourceBundleSha256,
        auditManifestSha256: createHash("sha256")
          .update(auditManifestBytes)
          .digest("hex"),
      });
      return {
        ready: true,
        detail: `${labels[id]} passed`,
        path: path.relative(projectDir, handoff.handoffDir)
          .replaceAll(path.sep, "/"),
      };
    }
    validators[id](await loadJson(artifactPath));
    return { ready: true, detail: `${labels[id]} passed`, path: relativePath };
  } catch (error) {
    return {
      ready: false,
      detail: `${labels[id]}: ${artifactError(error)}`,
      path: relativePath,
    };
  }
}

async function inspectExternal(projectDir, id, relativePath) {
  const artifactPath = path.resolve(projectDir, relativePath);
  try {
    const value = await loadJson(artifactPath);
    if (containsMemeV2Placeholder(value)) {
      throw new Error("artifact still contains empty or placeholder values");
    }
    if (id === "auditFindings") assertMemeV2AuditFindings(value);
    return {
      ready: true,
      detail: `${labels[id]} collected; final release gate must validate it`,
      path: relativePath,
    };
  } catch (error) {
    return {
      ready: false,
      detail: `${labels[id]}: ${artifactError(error)}`,
      path: relativePath,
    };
  }
}

function format(report) {
  const lines = [
    "Meme V2 release readiness",
    `Local preparation: ${report.implementationReady ? "PASS" : "BLOCKED"} (${report.summary.localReady}/${report.summary.localTotal})`,
  ];
  for (const gate of report.local) {
    lines.push(`  ${gate.ready ? "READY" : "BLOCK"} ${labels[gate.id]} - ${gate.detail}`);
  }
  lines.push(
    `External evidence: ${report.evidenceCollected ? "COLLECTED" : "BLOCKED"} (${report.summary.externalReady}/${report.summary.externalTotal})`,
  );
  for (const gate of report.external) {
    lines.push(`  ${gate.ready ? "READY" : "BLOCK"} ${labels[gate.id]} - ${gate.detail}`);
  }
  lines.push(`Overall state: ${report.state}`);
  if (report.readyForFinalAcceptance) {
    lines.push("Next: run check:meme-v2-release with the approved release record.");
  } else if (report.implementationReady) {
    lines.push("Next: collect independently reviewed audit and Devnet evidence; Localnet rehearsal evidence cannot satisfy the release gate.");
  } else {
    lines.push("Next: repair failed local preparation gates before collecting release evidence.");
  }
  return lines.join("\n");
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  const localEntries = await Promise.all(
    Object.entries(localArtifacts).map(async ([id, artifactPath]) => [
      id,
      await inspectLocal(options.projectDir, id, artifactPath),
    ]),
  );
  const externalEntries = await Promise.all(
    Object.entries(externalArtifacts).map(async ([id, artifactPath]) => [
      id,
      await inspectExternal(options.projectDir, id, artifactPath),
    ]),
  );
  const report = buildMemeV2ReadinessReport({
    localGates: Object.fromEntries(localEntries),
    externalGates: Object.fromEntries(externalEntries),
  });
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    projectDir: options.projectDir,
    ...report,
  };
  console.log(options.json ? JSON.stringify(output, null, 2) : format(output));
  if (!report.readyForFinalAcceptance && !options.allowBlocked) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`Meme V2 readiness check failed: ${error.message}`);
  process.exitCode = 2;
});
