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
import { REQUIRED_MODULES } from "../src/network-deps.js";

const script = fileURLToPath(
  new URL("../../scripts/devnet-create-economic-template.sh", import.meta.url),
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

function publishedModules(address) {
  return Object.entries(REQUIRED_MODULES[address]).map(([name, functions]) => ({
    abi: {
      address,
      name,
      exposed_functions: functions.map((functionName) => ({ name: functionName })),
    },
  }));
}

async function mockDevnet(moduleAddress) {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.method === "POST" && request.url === "/view") {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        const { function: functionId } = JSON.parse(body);
        const functionName = functionId.split("::").at(-1);
        const value = [
          "initialized",
          "templates_initialized",
          "graduation_templates_initialized",
        ].includes(functionName);
        response.end(JSON.stringify([value]));
      });
      return;
    }
    if (request.url === "/accounts/0x5/modules") {
      response.end(JSON.stringify(publishedModules("0x5")));
    } else if (request.url === "/accounts/0x7/modules") {
      response.end(JSON.stringify(publishedModules("0x7")));
    } else if (request.url === `/accounts/${moduleAddress}/module/meme_config`) {
      response.end(JSON.stringify({
        abi: {
          name: "meme_config",
          exposed_functions: [
            "set_template",
            "set_graduation_template",
            "template_exists",
            "graduation_template_exists",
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

test("documents a guarded Devnet Economic Template workflow", async () => {
  const result = await run(["--help"]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /default mode is read-only/i);
  assert.match(result.stdout, /--replace/);
  assert.match(result.stdout, /--apply/);
  assert.match(result.stdout, /--confirm/);
  assert.match(result.stdout, /Global Meme creation.*never enabled/i);
});

test("orders simulation, disabled launch, graduation, enable, and verification", async () => {
  const source = await readFile(script, "utf8");
  const simulation = source.indexOf("simulate-meme-v2-economics.js");
  const disabledLaunch = source.indexOf('"store-launch-disabled"');
  const graduation = source.indexOf('"store-graduation"');
  const enableLaunch = source.indexOf('"enable-launch"');
  const verification = source.indexOf("check-meme-v2-deployment.js");

  assert.ok(simulation >= 0);
  assert.ok(simulation < disabledLaunch);
  assert.ok(disabledLaunch < graduation);
  assert.ok(graduation < enableLaunch);
  assert.ok(enableLaunch < verification);
  assert.doesNotMatch(source, /meme_config::set_creation_enabled/);
  assert.match(source, /Economic Template .* already exists or is partially present/);
  assert.match(source, /action="replace-economic-template"/);
  assert.match(source, /globalCreationEnabled: false/);
});

test("completes a read-only preview against a compatible Devnet target", async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), "meme-economic-template-"));
  const moduleAddress = "0xabc";
  const { server, url } = await mockDevnet(moduleAddress);
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const profileDir = path.join(root, "profile");
  const aptosBin = path.join(root, "aptos");
  const deployment = path.join(root, "deployment.json");
  const envFile = path.join(root, "profile.env");
  await mkdir(path.join(profileDir, ".aptos"), { recursive: true });
  await writeFile(path.join(profileDir, ".aptos", "config.yaml"), "profiles: {}\n");
  await writeFile(
    aptosBin,
    `#!/usr/bin/env bash\nprintf '%s\\n' '{"Result":{"test":{"account":"${moduleAddress}","has_private_key":true}}}'\n`,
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

  const result = await run([
    "--deployment", deployment,
    "--env-file", envFile,
    "--report", path.join(root, "simulation.json"),
    "--evidence", path.join(root, "evidence.json"),
  ]);

  assert.equal(result.status, 0, JSON.stringify(result, null, 2));
  assert.match(result.stdout, /Dry run passed; no transaction was submitted/);
  assert.match(result.stdout, /create-economic-template:1/);
  assert.doesNotMatch(result.stdout, /Committed /);
});
