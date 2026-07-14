import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import test from "node:test";

const startScript = fileURLToPath(new URL("../../scripts/devnet-start.sh", import.meta.url));
const redeployScript = fileURLToPath(new URL("../../scripts/devnet-redeploy.sh", import.meta.url));

function runScript(script, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(script, args, { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("documents the existing Devnet startup workflow", async () => {
  const result = await runScript(startScript, ["--help"]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /existing Devnet deployment/);
  assert.match(result.stdout, /--skip-install/);
  assert.match(result.stdout, /never\s+prints or persists it/);
});

test("documents the full Devnet redeployment workflow", async () => {
  const result = await runScript(redeployScript, ["--help"]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /compatibility gate/);
  assert.match(result.stdout, /--no-start/);
  assert.match(result.stdout, /--no-fund/);
});

test("start rejects a missing deployment before npm startup", async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "aptos-clob-devnet-start-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));

  const result = await runScript(startScript, [
    "--deployment", path.join(root, "missing.json"),
    "--skip-install",
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Devnet deployment file not found/);
  assert.match(result.stderr, /devnet-redeploy\.sh/);
});

test("start rejects a malformed deployment configuration", async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "aptos-clob-devnet-config-"));
  const deployment = path.join(root, "deployment.json");
  writeFileSync(deployment, JSON.stringify({ configured: true, network: "testnet" }));
  context.after(() => rmSync(root, { recursive: true, force: true }));

  const result = await runScript(startScript, [
    "--deployment", deployment,
    "--skip-install",
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid Devnet deployment configuration/);
});
