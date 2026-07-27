import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../scripts/check-meme-v2-audit-findings.js", import.meta.url),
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

test("documents the independently bound audit findings gate", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /open P0, P1, or/);
  assert.match(result.stdout, /retested evidence digest/);
  assert.match(result.stdout, /exact register bytes by SHA-256/);
});

test("reports open release blockers from a findings register", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-findings-"));
  try {
    const registerPath = path.join(directory, "findings.json");
    await writeFile(registerPath, `${JSON.stringify({
      schemaVersion: 1,
      registerId: "meme-v2-audit-findings-v1",
      auditReportReference: "audit.pdf",
      sourceBundleSha256: "a".repeat(64),
      auditReportSha256: "b".repeat(64),
      finalizedAt: "2026-07-27T00:00:00Z",
      findings: [{
        id: "AUD-001",
        severity: "P2",
        status: "open",
        title: "Rounding edge case",
        component: "meme_curve_math",
        reportReference: "Section 3.2",
      }],
    })}\n`);

    const result = await run(["--register", registerPath]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Open blockers: P0=0 P1=0 P2=1/);
    assert.match(result.stdout, /Result: BLOCKED/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
