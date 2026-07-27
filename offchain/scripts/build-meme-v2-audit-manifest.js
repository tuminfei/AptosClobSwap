import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMemeSecurityManifest } from "../src/meme-security-audit.js";
import { assertMemeV2ThreatModel } from "../src/meme-v2-threat-model.js";

const projectDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

async function listMoveFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listMoveFiles(target));
    } else if (entry.isFile() && entry.name.endsWith(".move")) {
      files.push(target);
    }
  }
  return files;
}

function git(args) {
  return execFileSync("git", args, {
    cwd: projectDir,
    encoding: "utf8",
  }).trim();
}

const outputPath = path.resolve(
  projectDir,
  argument(
    "--output",
    ".audit/meme-v2-security-manifest.json",
  ),
);
const threatModelPath = path.resolve(
  projectDir,
  argument(
    "--threat-model",
    "docs/evidence/meme-v2-threat-model-v1.json",
  ),
);
const scopedStatus = git([
  "status",
  "--porcelain",
  "--",
  "Move.toml",
  "sources",
]);
const scopeDirty = scopedStatus.length > 0;
if (scopeDirty && !process.argv.includes("--allow-dirty")) {
  throw new Error(
    "Move audit scope has uncommitted changes; commit it or pass --allow-dirty for an internal, non-release manifest",
  );
}

const absoluteFiles = [
  path.join(projectDir, "Move.toml"),
  ...await listMoveFiles(path.join(projectDir, "sources")),
];
const files = await Promise.all(absoluteFiles.map(async (absolutePath) => ({
  path: path.relative(projectDir, absolutePath).replaceAll(path.sep, "/"),
  content: await readFile(absolutePath),
})));
const threatModelBytes = await readFile(threatModelPath);
const threatModelReport = assertMemeV2ThreatModel(
  JSON.parse(threatModelBytes.toString("utf8")),
);
const manifest = buildMemeSecurityManifest({
  gitCommit: git(["rev-parse", "HEAD"]),
  scopeDirty,
  releaseEligible: !scopeDirty,
  threatModel: {
    modelId: threatModelReport.modelId,
    status: "pass",
    threatCount: threatModelReport.threatCount,
    highestResidualRisk: threatModelReport.highestResidualRisk,
    externalReviewRequired: threatModelReport.externalReviewRequired,
    modelSha256: createHash("sha256").update(threatModelBytes).digest("hex"),
  },
}, files);

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Meme V2 audit manifest: ${outputPath}`);
console.log(`Source bundle SHA-256: ${manifest.scope.sourceBundleSha256}`);
console.log(`Capability caller gate: ${manifest.automatedGates.sensitiveMoveCallers.status}`);
console.log(`Threat model gate: ${manifest.threatModel.status}`);
console.log(`Threat model SHA-256: ${manifest.threatModel.modelSha256}`);
console.log(`Release eligible: ${manifest.releaseEligible}`);
