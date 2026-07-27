import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  prepareMemeV2AuditHandoff,
} from "../src/meme-v2-audit-handoff.js";

const defaultProjectDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const SUPPORTING_FILES = Object.freeze([
  {
    source: "docs/evidence/meme-v2-threat-model-v1.json",
    destination: "evidence/meme-v2-threat-model-v1.json",
    role: "evidence",
    expected: "threatModel",
  },
  {
    source: "docs/meme-v2-security-audit.md",
    destination: "guides/meme-v2-security-audit.md",
    role: "guide",
  },
  {
    source: "docs/meme-v2-threat-model.md",
    destination: "guides/meme-v2-threat-model.md",
    role: "guide",
  },
  {
    source: "docs/templates/meme-v2-audit-attestation.json",
    destination: "templates/meme-v2-audit-attestation.json",
    role: "template",
  },
  {
    source: "docs/templates/meme-v2-audit-findings.json",
    destination: "templates/meme-v2-audit-findings.json",
    role: "template",
  },
]);

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = {
    projectDir: defaultProjectDir,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--project-dir") {
      options.projectDir = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--manifest") {
      options.manifestPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--output-dir") {
      options.outputDir = path.resolve(take(argv, index, option));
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
  console.log(`Usage: node scripts/prepare-meme-v2-audit-handoff.js [options]

Options:
  --project-dir <path>  Aptos CLOB Swap project directory
  --manifest <path>     Clean audit manifest
  --output-dir <path>   Destination for the read-only handoff snapshot
  --json                Print the machine-readable preparation report
  --help                Show this help

The command exports reviewed Move files directly from the manifest's Git commit,
verifies every byte against the clean audit manifest, and adds the threat model,
audit guides, and response templates. Existing files are never overwritten.
The output includes a deterministic handoff manifest and SHA-256 checksum.`);
}

function git(projectDir, args) {
  return execFileSync("git", args, {
    cwd: projectDir,
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  const manifestPath = options.manifestPath
    ?? path.join(options.projectDir, ".audit/meme-v2-security-manifest.json");
  const auditManifestBytes = await readFile(manifestPath);
  const auditManifest = JSON.parse(auditManifestBytes.toString("utf8"));
  const sourceBundleSha256 = auditManifest?.scope?.sourceBundleSha256;
  const gitPrefix = git(options.projectDir, ["rev-parse", "--show-prefix"])
    .toString("utf8")
    .trim();
  const sourceFiles = (auditManifest?.scope?.files ?? []).map((file) => ({
    path: file.path,
    content: git(options.projectDir, [
      "show",
      `${auditManifest.gitCommit}:${gitPrefix}${file.path}`,
    ]),
  }));
  const supportingFiles = [{
    path: "evidence/meme-v2-security-manifest.json",
    role: "evidence",
    content: auditManifestBytes,
  }];
  const inputFingerprint = createHash("sha256").update(auditManifestBytes);
  for (const support of SUPPORTING_FILES) {
    const content = await readFile(path.join(options.projectDir, support.source));
    supportingFiles.push({
      path: support.destination,
      role: support.role,
      content,
      expectedSha256: support.expected === "threatModel"
        ? auditManifest?.threatModel?.modelSha256
        : undefined,
    });
    inputFingerprint
      .update(`${support.destination}\0`)
      .update(createHash("sha256").update(content).digest("hex"))
      .update("\n");
  }
  const outputDir = options.outputDir
    ?? path.join(
      options.projectDir,
      ".audit/handoff",
      `${sourceBundleSha256}-${inputFingerprint.digest("hex").slice(0, 12)}`,
    );

  const report = await prepareMemeV2AuditHandoff({
    outputDir,
    auditManifestBytes,
    sourceFiles,
    supportingFiles,
  });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Meme V2 audit handoff: ${report.outputDir}`);
    console.log(`Source bundle SHA-256: ${report.sourceBundleSha256}`);
    console.log(`Handoff manifest SHA-256: ${report.handoffManifestSha256}`);
    console.log(
      `Files: ${report.summary.files}; created ${report.summary.created}; unchanged ${report.summary.unchanged}`,
    );
  }
}

main().catch((error) => {
  console.error(`Meme V2 audit handoff preparation failed: ${error.message}`);
  process.exitCode = 2;
});
