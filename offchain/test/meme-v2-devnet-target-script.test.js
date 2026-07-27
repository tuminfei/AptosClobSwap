import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL(
  "../scripts/build-meme-v2-devnet-target-evidence.js",
  import.meta.url,
));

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

test("documents a read-only Devnet target evidence command", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /This command is read-only/);
  assert.match(result.stdout, /--allow-rpc-host/);
});

test("rejects an unapproved RPC host before making a network request", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-target-"));
  const deploymentPath = path.join(directory, "deployment.json");
  await writeFile(deploymentPath, JSON.stringify({
    network: "devnet",
    chainId: 243,
    moduleAddress: moduleAddressForTest(),
    restUrl: "https://unapproved.invalid/v1",
  }));
  const result = await run(["--deployment", deploymentPath]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /RPC host unapproved.invalid is not approved/);
  assert.doesNotMatch(result.stderr, /fetch failed|ENOTFOUND/);
});

function moduleAddressForTest() {
  return `0x${"1".repeat(64)}`;
}
