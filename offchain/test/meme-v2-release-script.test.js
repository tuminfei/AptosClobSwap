import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../scripts/check-meme-v2-release.js", import.meta.url),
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

test("documents the fail-closed offline release gate", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /offline and fail-closed/);
  assert.match(result.stdout, /independent audit attestation/);
  assert.match(result.stdout, /SHA-256 digest/);
});

test("requires an explicit release record", async () => {
  const result = await run([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--record is required/);
});

test("loads a complete artifact bundle and reports gate violations", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-release-"));
  const artifactNames = [
    "audit-manifest.json",
    "audit-attestation.json",
    "audit-findings.json",
    "canary-config.json",
    "canary-deployment.json",
    "canary-evidence.json",
    "recovery-evidence.json",
    "gas-report.json",
  ];
  try {
    await Promise.all(
      artifactNames.map((name) => writeFile(
        path.join(directory, name),
        "{}\n",
      )),
    );
    const artifacts = {
      auditManifest: artifactNames[0],
      auditAttestation: artifactNames[1],
      auditFindings: artifactNames[2],
      canaryConfig: artifactNames[3],
      canaryDeployment: artifactNames[4],
      canaryEvidence: artifactNames[5],
      recoveryEvidence: artifactNames[6],
      gasReport: artifactNames[7],
    };
    const recordPath = path.join(directory, "release-record.json");
    await writeFile(recordPath, `${JSON.stringify({ artifacts })}\n`);

    const result = await run(["--record", recordPath]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Artifacts checked: 8/);
    assert.match(result.stdout, /Acceptance digest: not issued/);
    assert.match(result.stdout, /Result: BLOCKED/);
    assert.doesNotMatch(result.stderr, /ENOENT|JSON/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
