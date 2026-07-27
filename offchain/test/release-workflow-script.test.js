import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const localRelease = fileURLToPath(
  new URL("../../scripts/localnet-release.sh", import.meta.url),
);
const devnetRelease = fileURLToPath(
  new URL("../../scripts/devnet-release.sh", import.meta.url),
);

function run(script, args = ["--help"]) {
  return new Promise((resolve, reject) => {
    const child = spawn(script, args);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("documents the complete detached Localnet release workflow", async () => {
  const result = await run(localRelease);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /combined Move package/);
  assert.match(result.stdout, /API\/frontend and funded liquidity Bot/);
  assert.match(result.stdout, /local-dev-stop\.sh/);

  const source = await readFile(localRelease, "utf8");
  assert.match(source, /APTOS_LOCAL_DETACH=1/);
  assert.match(source, /meme_launchpad/);
  assert.match(source, /Localnet release verified/);
});

test("documents one audited Devnet release with host and Docker runtime choices", async () => {
  const result = await run(devnetRelease);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /offline audit admission/);
  assert.match(result.stdout, /--start-host/);
  assert.match(result.stdout, /--start-docker/);
  assert.match(result.stdout, /creation remains closed/i);
});

test("orders Devnet admission, package publication, Meme initialization, and verification", async () => {
  const source = await readFile(devnetRelease, "utf8");
  const admission = source.indexOf("check-meme-v2-canary-admission.js");
  const publication = source.indexOf('"$SCRIPT_DIR/devnet-deploy.sh" \\\n  --profile');
  const memeInitialization = source.indexOf('"$SCRIPT_DIR/meme-v2-deploy.sh" \\\n  --network devnet');
  const readOnlyVerification = source.lastIndexOf("--check-only");

  assert.ok(admission >= 0);
  assert.ok(admission < publication);
  assert.ok(publication < memeInitialization);
  assert.ok(memeInitialization < readOnlyVerification);
  assert.doesNotMatch(source, /--enable-creation/);
  assert.match(source, /releaseMode: "devnet-canary"/);
});

test("rejects runtime-only flags without selecting a runtime", async () => {
  const result = await run(devnetRelease, ["--port", "3300"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--port requires --start-host or --start-docker/);
});
