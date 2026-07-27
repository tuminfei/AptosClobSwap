import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../scripts/check-meme-v2-canary-admission.js", import.meta.url),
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

test("documents a fully offline and fail-closed canary admission gate", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /offline, fail-closed/);
  assert.match(result.stdout, /closed P0\/P1\/P2 findings/);
  assert.match(result.stdout, /does not read keys/);
  assert.match(result.stdout, /submit transactions/);
});

test("requires the explicit restricted canary configuration", async () => {
  const result = await run([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--canary-config is required/);
});
