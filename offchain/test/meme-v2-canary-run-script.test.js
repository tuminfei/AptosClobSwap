import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../scripts/prepare-meme-v2-canary-run.js", import.meta.url),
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

test("documents an offline, non-overwriting schema-v2 preparation flow", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /schema-v2 run record/);
  assert.match(result.stdout, /never\s+overwrites/i);
  assert.match(result.stdout, /does not read keys/);
  assert.match(result.stdout, /contact RPC/);
});

test("requires two explicit public actor addresses", async () => {
  const result = await run(["--actor", `0x${"1".repeat(64)}`]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--actor must be supplied at least twice/);
});
