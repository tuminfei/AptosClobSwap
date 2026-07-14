import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { REQUIRED_MODULES } from "../src/network-deps.js";

const script = fileURLToPath(new URL("../../scripts/devnet-deploy.sh", import.meta.url));

function runScript(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(script, args, { env: process.env });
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

  const result = await runScript(["--check-only", "--rest-url", url]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Result: COMPATIBLE/);
  assert.match(result.stdout, /No transaction was submitted/);
});

test("rejects a non-Devnet chain before dependency or profile work", async (context) => {
  const { server, url } = await mockAptosNode(2);
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const result = await runScript(["--check-only", "--rest-url", url]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /expected Aptos Devnet chain ID 241/);
  assert.doesNotMatch(result.stdout, /dependency check/);
});
