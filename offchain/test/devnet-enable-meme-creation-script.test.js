import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../../scripts/devnet-enable-meme-creation.sh", import.meta.url),
);

function run(args) {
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

async function mockDevnet(moduleAddress, creationStates = [false]) {
  let creationReads = 0;
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.method === "POST" && request.url === "/view") {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        const { function: functionId } = JSON.parse(body);
        const functionName = functionId.split("::").at(-1);
        if (functionName === "creation_enabled") {
          const index = Math.min(creationReads, creationStates.length - 1);
          creationReads += 1;
          response.end(JSON.stringify([creationStates[index]]));
        } else if (functionName === "controller_address") {
          response.end(JSON.stringify(["0xcafe"]));
        } else {
          response.end(JSON.stringify([true]));
        }
      });
      return;
    }
    if (request.url === `/accounts/${moduleAddress}/module/meme_config`) {
      response.end(JSON.stringify({
        abi: {
          exposed_functions: [
            "set_creation_enabled",
            "creation_enabled",
            "template_enabled",
            "graduation_template_exists",
            "controller_address",
          ].map((name) => ({ name })),
        },
      }));
    } else if (request.url === `/accounts/${moduleAddress}/module/meme_market_adapter`) {
      response.end(JSON.stringify({
        abi: {
          exposed_functions: [
            "is_integrator_authorized",
          ].map((name) => ({ name })),
        },
      }));
    } else if (request.url?.includes("/balance/")) {
      response.end("100000000");
    } else {
      response.end(JSON.stringify({ chain_id: 243, ledger_version: "1000" }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}`,
  };
}

async function fixture(context, creationStates = [false]) {
  const root = await mkdtemp(path.join(tmpdir(), "meme-enable-creation-"));
  const moduleAddress = "0xabc";
  const { server, url } = await mockDevnet(moduleAddress, creationStates);
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const profileDir = path.join(root, "profile");
  const aptosBin = path.join(root, "aptos");
  const deployment = path.join(root, "deployment.json");
  const envFile = path.join(root, "profile.env");
  const evidence = path.join(root, "evidence.json");
  await mkdir(path.join(profileDir, ".aptos"), { recursive: true });
  await writeFile(path.join(profileDir, ".aptos", "config.yaml"), "profiles: {}\n");
  await writeFile(
    aptosBin,
    [
      "#!/usr/bin/env bash",
      'if [[ "$*" == *"config show-profiles"* ]]; then',
      `  printf '%s\\n' '{"Result":{"test":{"account":"${moduleAddress}","has_private_key":true}}}'`,
      "else",
      "  printf '%s\\n' '{\"Result\":{\"transaction_hash\":\"0x123\"}}'",
      "fi",
      "",
    ].join("\n"),
  );
  await chmod(aptosBin, 0o700);
  await writeFile(deployment, JSON.stringify({
    configured: true,
    network: "devnet",
    moduleAddress,
    restUrl: url,
    chainId: 243,
  }));
  await writeFile(
    envFile,
    [
      `export APTOS_BIN='${aptosBin}'`,
      "export APTOS_DEVNET_PROFILE='test'",
      `export APTOS_DEVNET_PROFILE_DIR='${profileDir}'`,
      `export APTOS_DEVNET_REST_URL='${url}'`,
      "export APTOS_DEVNET_CHAIN_ID=243",
      "",
    ].join("\n"),
  );
  return { deployment, envFile, evidence };
}

test("documents a guarded, read-only-by-default enablement workflow", async () => {
  const result = await run(["--help"]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /default mode is read-only/i);
  assert.match(result.stdout, /--apply/);
  assert.match(result.stdout, /--confirm/);
  assert.match(result.stdout, /set_creation_enabled\(true\)/);
});

test("previews enablement without submitting a transaction", async (context) => {
  const target = await fixture(context);
  const result = await run([
    "--deployment", target.deployment,
    "--env-file", target.envFile,
    "--evidence", target.evidence,
  ]);

  assert.equal(result.status, 0, JSON.stringify(result, null, 2));
  assert.match(result.stdout, /Dry run passed; no transaction was submitted/);
  assert.match(result.stdout, /enable-meme-creation:1/);
  assert.doesNotMatch(result.stdout, /Global Meme creation is enabled\./);
});

test("enables creation only with the exact confirmation and writes evidence", async (context) => {
  const target = await fixture(context, [false, true]);
  const result = await run([
    "--deployment", target.deployment,
    "--env-file", target.envFile,
    "--evidence", target.evidence,
    "--apply",
    "--confirm", "enable-meme-creation:1",
  ]);

  assert.equal(result.status, 0, JSON.stringify(result, null, 2));
  assert.match(result.stdout, /Global Meme creation is enabled\./);
  assert.match(result.stdout, /Transaction: 0x123/);
  const evidence = JSON.parse(await readFile(target.evidence, "utf8"));
  assert.equal(evidence.creationEnabled, true);
  assert.equal(evidence.transactionHash, "0x123");
  assert.equal(evidence.checks.controllerAuthorized, true);
});

test("rejects an incorrect confirmation", async (context) => {
  const target = await fixture(context);
  const result = await run([
    "--deployment", target.deployment,
    "--env-file", target.envFile,
    "--apply",
    "--confirm", "enable-meme-creation:2",
  ]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Confirmation mismatch/);
});
