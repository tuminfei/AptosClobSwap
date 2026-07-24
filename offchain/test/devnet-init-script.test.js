import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("../../scripts/devnet-init.sh", import.meta.url));

function runScript(args, env = process.env) {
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

async function mockLedger(chainId, balance = "0") {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url?.includes("/balance/")) {
      response.end(balance);
    } else {
      response.end(JSON.stringify({ chain_id: chainId, ledger_version: "123" }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}`,
  };
}

test("documents Devnet profile initialization options", async () => {
  const result = await runScript(["--help"]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /--fund-amount <octas>/);
  assert.match(result.stdout, /never prints the private key/);
});

test("rejects a non-Devnet chain before creating profile files", async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "aptos-clob-devnet-init-"));
  const profileDir = path.join(root, "profile");
  const envFile = path.join(root, "profile.env");
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ chain_id: 2, ledger_version: "123" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  const result = await runScript(
    [
      "--rest-url", `http://127.0.0.1:${server.address().port}`,
      "--profile-dir", profileDir,
      "--env-file", envFile,
      "--no-fund",
    ],
    { ...process.env, APTOS_DEVNET_CHAIN_ID: "241" },
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /expected chain ID 241, received 2/);
  assert.equal(existsSync(profileDir), false);
  assert.equal(existsSync(envFile), false);
});

test("creates a reusable profile environment without exposing a private key", async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "aptos-clob-devnet-profile-"));
  const profileDir = path.join(root, "profile");
  const envFile = path.join(root, "profile.env");
  const fakeAptos = path.join(root, "aptos");
  const account = "a".repeat(64);
  writeFileSync(fakeAptos, `#!/usr/bin/env bash
set -e
if [[ "$1" == "init" ]]; then
  mkdir -p .aptos
  printf 'profiles: {}\\n' >.aptos/config.yaml
elif [[ "$1" == "config" && "$2" == "show-profiles" ]]; then
  printf '{"Result":{"aptos-clob-swap-devnet":{"account":"${account}","has_private_key":true}}}\\n'
else
  exit 3
fi
`);
  chmodSync(fakeAptos, 0o700);
  const { server, url } = await mockLedger(241, "100000000");
  context.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  const result = await runScript([
    "--rest-url", url,
    "--profile-dir", profileDir,
    "--env-file", envFile,
    "--no-fund",
  ], {
    ...process.env,
    APTOS_BIN: fakeAptos,
    APTOS_DEVNET_CHAIN_ID: "241",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`Devnet publisher address: 0x${account}`));
  assert.match(result.stdout, /Balance: 100000000 octas/);
  const environment = readFileSync(envFile, "utf8");
  assert.match(environment, new RegExp(`APTOS_DEVNET_PUBLISHER_ADDRESS=0x${account}`));
  assert.match(environment, /APTOS_DEVNET_CHAIN_ID=241/);
  assert.doesNotMatch(environment, /PRIVATE_KEY/);
});
