import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  prepareMemeV2AuditHandoff,
} from "../src/meme-v2-audit-handoff.js";

const projectDir = fileURLToPath(new URL("../..", import.meta.url));
const script = fileURLToPath(
  new URL("../scripts/check-meme-v2-readiness.js", import.meta.url),
);

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args]);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

async function prepareLocalArtifacts(directory) {
  const files = [
    "docs/evidence/meme-v2-economics-v1.json",
    "docs/evidence/meme-v2-threat-model-v1.json",
    "docs/evidence/meme-v2-devnet-target-readiness.json",
    "docs/evidence/meme-v2-gas-localnet.json",
    "docs/evidence/meme-v2-recovery-localnet.json",
    "config/meme-v2.devnet-canary.json",
  ];
  for (const relativePath of files) {
    const target = path.join(directory, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(projectDir, relativePath), target);
  }
  const sourceFiles = [
    { path: "Move.toml", content: Buffer.from("[package]\nname = \"Audit\"\n") },
    {
      path: "sources/audit.move",
      content: Buffer.from("module audit::audit {}\n"),
    },
  ];
  const manifestFiles = sourceFiles.map((file) => ({
    path: file.path,
    bytes: file.content.byteLength,
    sha256: createHash("sha256").update(file.content).digest("hex"),
  }));
  const sourceBundleSha256 = createHash("sha256")
    .update(manifestFiles
      .map((file) => `${file.path}\0${file.sha256}\n`)
      .join(""))
    .digest("hex");
  const threatModelBytes = await readFile(path.join(
    directory,
    "docs/evidence/meme-v2-threat-model-v1.json",
  ));
  const manifestPath = path.join(
    directory,
    ".audit/meme-v2-security-manifest.json",
  );
  await mkdir(path.dirname(manifestPath), { recursive: true });
  const manifestBytes = Buffer.from(`${JSON.stringify({
    schemaVersion: 1,
    packageName: "AptosClobSwap",
    gitCommit: "a".repeat(40),
    scopeDirty: false,
    releaseEligible: true,
    scope: {
      fileCount: manifestFiles.length,
      sourceBundleSha256,
      files: manifestFiles,
    },
    automatedGates: { sensitiveMoveCallers: { status: "pass" } },
    threatModel: {
      status: "pass",
      modelSha256: createHash("sha256").update(threatModelBytes).digest("hex"),
    },
  })}\n`);
  await writeFile(manifestPath, manifestBytes);
  await prepareMemeV2AuditHandoff({
    outputDir: path.join(directory, ".audit/handoff/test"),
    auditManifestBytes: manifestBytes,
    sourceFiles,
    supportingFiles: [
      {
        path: "evidence/meme-v2-security-manifest.json",
        role: "evidence",
        content: manifestBytes,
      },
      {
        path: "evidence/meme-v2-threat-model-v1.json",
        role: "evidence",
        content: threatModelBytes,
        expectedSha256: createHash("sha256")
          .update(threatModelBytes)
          .digest("hex"),
      },
    ],
  });
}

test("documents a non-signing offline readiness inventory", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /offline command/);
  assert.match(result.stdout, /does not read private keys/);
  assert.match(result.stdout, /final check:meme-v2-release/);
});

test("passes local gates while preserving external release blockers", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-ready-"));
  try {
    await prepareLocalArtifacts(directory);
    const blocked = await run(["--project-dir", directory, "--json"]);
    assert.equal(blocked.status, 1);
    const report = JSON.parse(blocked.stdout);
    assert.equal(report.implementationReady, true);
    assert.equal(report.state, "external-evidence-blocked");
    assert.equal(report.summary.localReady, report.summary.localTotal);
    assert.equal(report.summary.externalReady, 0);

    const informational = await run([
      "--project-dir",
      directory,
      "--allow-blocked",
    ]);
    assert.equal(informational.status, 0);
    assert.match(informational.stdout, /Local preparation: PASS/);
    assert.match(informational.stdout, /MV2-904 independent audit/);
    assert.match(informational.stdout, /Overall state: external-evidence-blocked/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
