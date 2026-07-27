import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
import {
  MEME_V2_RELEASE_ARTIFACTS,
} from "../src/meme-v2-release-bundle.js";

const script = fileURLToPath(
  new URL("../scripts/prepare-meme-v2-release.js", import.meta.url),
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

async function prepareSources(root) {
  for (const artifact of MEME_V2_RELEASE_ARTIFACTS) {
    if (artifact.id === "canaryDeployment") continue;
    const target = path.join(root, artifact.sources.at(-1));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify({ artifact: artifact.id })}\n`);
  }
}

test("documents non-destructive and credential-safe preparation", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /never\s+overwrites/i);
  assert.match(result.stdout, /rejects sensitive/);
  assert.match(result.stdout, /Generated Devnet evidence is preferred/);
});

test("can scaffold an incomplete bundle and fail it on demand", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-bundle-cli-"));
  try {
    await prepareSources(directory);
    const scaffold = await run([
      "--project-dir",
      directory,
      "--json",
    ]);
    assert.equal(scaffold.status, 0);
    const report = JSON.parse(scaffold.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.summary.created, 8);
    assert.equal(report.summary.missingSource, 1);

    const strict = await run([
      "--project-dir",
      directory,
      "--require-complete",
    ]);
    assert.equal(strict.status, 1);
    assert.match(strict.stdout, /Missing generated Devnet artifacts/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
