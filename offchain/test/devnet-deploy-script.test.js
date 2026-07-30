import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { REQUIRED_MODULES } from "../src/network-deps.js";
import { readFile } from "node:fs/promises";

const script = fileURLToPath(new URL("../../scripts/devnet-deploy.sh", import.meta.url));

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

function publishedModules(address) {
  return Object.entries(REQUIRED_MODULES[address]).map(([name, functions]) => ({
    abi: {
      name,
      exposed_functions: functions.map((functionName) => ({ name: functionName })),
    },
  }));
}

async function mockAptosNode(chainId) {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/accounts/0x5/modules") {
      response.end(JSON.stringify(publishedModules("0x5")));
    } else if (request.url === "/accounts/0x7/modules") {
      response.end(JSON.stringify(publishedModules("0x7")));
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

test("passes check-only for a compatible Devnet endpoint", async (context) => {
  const { server, url } = await mockAptosNode(241);
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const result = await runScript(
    ["--check-only", "--rest-url", url],
    { ...process.env, APTOS_DEVNET_CHAIN_ID: "241" },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Result: COMPATIBLE/);
  assert.match(result.stdout, /No transaction was submitted/);
});

test("rejects a non-Devnet chain before dependency or profile work", async (context) => {
  const { server, url } = await mockAptosNode(2);
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const result = await runScript(
    ["--check-only", "--rest-url", url],
    { ...process.env, APTOS_DEVNET_CHAIN_ID: "241" },
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /expected chain ID 241, received 2/);
  assert.doesNotMatch(result.stdout, /dependency check/);
});

test("enforces audit admission by default before Devnet network or signer access", async () => {
  const source = await readFile(script, "utf8");
  const admission = source.indexOf("check-meme-v2-canary-admission.js");
  const network = source.indexOf('ledger_info="$(curl');
  const profile = source.indexOf("profile_exists=0");
  const publish = source.indexOf("move publish");

  assert.ok(admission >= 0);
  assert.ok(admission < network);
  assert.ok(admission < profile);
  assert.ok(admission < publish);
  assert.match(source, /Devnet publication blocked before network, profile, or signer access/);
  assert.match(source, /SKIP_AUDIT.*== "1"/);
  assert.match(source, /auditSkipped: \$auditSkipped/);
});

test("documents the explicit unaudited Devnet publication flag", async () => {
  const help = await runScript(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--skip-audit/);
  assert.match(help.stdout, /DANGER/);

  const incompatible = await runScript(["--check-only", "--skip-audit"]);
  assert.equal(incompatible.status, 2);
  assert.match(incompatible.stderr, /not applicable with --check-only/);
});
