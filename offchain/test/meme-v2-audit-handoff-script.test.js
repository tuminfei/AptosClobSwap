import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const prepareScript = fileURLToPath(
  new URL("../scripts/prepare-meme-v2-audit-handoff.js", import.meta.url),
);
const checkScript = fileURLToPath(
  new URL("../scripts/check-meme-v2-audit-handoff.js", import.meta.url),
);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function run(script, args) {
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

async function write(root, relativePath, content) {
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

test("documents immutable preparation and read-only verification", async () => {
  const prepared = await run(prepareScript, ["--help"]);
  const checked = await run(checkScript, ["--help"]);
  assert.equal(prepared.status, 0);
  assert.equal(checked.status, 0);
  assert.match(prepared.stdout, /Git commit/);
  assert.match(prepared.stdout, /never overwritten/);
  assert.match(checked.stdout, /absence of extra files/);
  assert.match(checked.stdout, /does not sign an audit decision/);
});

test("exports source from the frozen Git commit and verifies the snapshot", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-handoff-cli-"));
  try {
    const moveToml = Buffer.from("[package]\nname = \"Audit\"\n");
    const moveSource = Buffer.from("module audit::audit {}\n");
    await write(directory, "Move.toml", moveToml);
    await write(directory, "sources/audit.move", moveSource);
    execFileSync("git", ["init", "-q"], { cwd: directory });
    execFileSync("git", ["config", "user.email", "audit@example.com"], {
      cwd: directory,
    });
    execFileSync("git", ["config", "user.name", "Audit Test"], {
      cwd: directory,
    });
    execFileSync("git", ["add", "Move.toml", "sources/audit.move"], {
      cwd: directory,
    });
    execFileSync("git", ["commit", "-qm", "audit source"], { cwd: directory });
    const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: directory,
      encoding: "utf8",
    }).trim();
    const files = [
      { path: "Move.toml", bytes: moveToml.length, sha256: sha256(moveToml) },
      {
        path: "sources/audit.move",
        bytes: moveSource.length,
        sha256: sha256(moveSource),
      },
    ];
    const sourceBundleSha256 = sha256(
      files.map((file) => `${file.path}\0${file.sha256}\n`).join(""),
    );
    const threatModel = Buffer.from('{"model":"meme-v2"}\n');
    const auditManifest = {
      schemaVersion: 1,
      packageName: "AptosClobSwap",
      gitCommit,
      scopeDirty: false,
      releaseEligible: true,
      threatModel: { modelSha256: sha256(threatModel) },
      scope: {
        fileCount: files.length,
        sourceBundleSha256,
        files,
      },
    };
    await write(
      directory,
      ".audit/meme-v2-security-manifest.json",
      `${JSON.stringify(auditManifest)}\n`,
    );
    await write(
      directory,
      "docs/evidence/meme-v2-threat-model-v1.json",
      threatModel,
    );
    await write(directory, "docs/meme-v2-security-audit.md", "# Audit\n");
    await write(directory, "docs/meme-v2-threat-model.md", "# Threats\n");
    await write(
      directory,
      "docs/templates/meme-v2-audit-attestation.json",
      "{}\n",
    );
    await write(
      directory,
      "docs/templates/meme-v2-audit-findings.json",
      "{}\n",
    );
    const outputDir = path.join(directory, ".audit/handoff/test");
    const prepared = await run(prepareScript, [
      "--project-dir",
      directory,
      "--output-dir",
      outputDir,
      "--json",
    ]);
    assert.equal(prepared.status, 0, prepared.stderr);
    const report = JSON.parse(prepared.stdout);
    assert.equal(report.sourceBundleSha256, sourceBundleSha256);

    const checked = await run(checkScript, [
      "--handoff-dir",
      outputDir,
      "--json",
    ]);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(JSON.parse(checked.stdout).pass, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
