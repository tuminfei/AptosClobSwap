import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const project = fileURLToPath(new URL("../..", import.meta.url));
const buildScript = path.join(project, "scripts/multisig-build-payload.sh");
const proposalScript = path.join(project, "scripts/multisig-proposal.sh");

function run(script, args, env = process.env) {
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

async function tempDirectory(context) {
  const directory = await mkdtemp(path.join(tmpdir(), "aptos-clob-multisig-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function fakeAptos(directory) {
  const executable = path.join(directory, "aptos");
  await writeFile(executable, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "\${FAKE_APTOS_LOG:?}"
if [[ "$1" == "move" && "$2" == "build-publish-payload" ]]; then
  output=""
  while (($# > 0)); do
    if [[ "$1" == "--json-output-file" ]]; then
      output="$2"
      break
    fi
    shift
  done
  printf '%s\\n' '{"function_id":"0x1::code::publish_package_txn","type_args":[],"args":[{"type":"hex","value":"0x01"},{"type":"hex","value":["0x02"]}]}' > "$output"
elif [[ "$1" == "multisig" && "$2" == "verify-proposal" ]]; then
  printf '%s\\n' '{"Result":{"Status":"Transaction match"}}'
fi
`);
  await chmod(executable, 0o755);
  return executable;
}

async function mockMultisigNode(context, chainId = 4) {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.method === "GET") {
      response.end(JSON.stringify({ chain_id: chainId, ledger_version: "100" }));
      return;
    }
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const payload = JSON.parse(body);
      if (payload.function.endsWith("::last_resolved_sequence_number")) {
        response.end(JSON.stringify(["8"]));
      } else if (payload.function.endsWith("::can_be_executed")) {
        response.end(JSON.stringify([true]));
      } else {
        response.statusCode = 400;
        response.end(JSON.stringify({ message: "unexpected view" }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("builds deterministic Treasury payload and chain-bound manifest", async (context) => {
  const directory = await tempDirectory(context);
  const payload = path.join(directory, "transfer.json");
  const result = await run(buildScript, [
    "transfer-apt",
    "--multisig-address", "0xAbC",
    "--network", "local",
    "--rest-url", "http://127.0.0.1:8080/v1",
    "--chain-id", "4",
    "--recipient", "0xDef",
    "--amount", "100000000",
    "--output", payload,
  ]);

  assert.equal(result.status, 0, result.stderr);
  const transaction = JSON.parse(await readFile(payload, "utf8"));
  assert.deepEqual(transaction, {
    function_id: "0x1::aptos_account::transfer",
    type_args: [],
    args: [
      { type: "address", value: "0xdef" },
      { type: "u64", value: "100000000" },
    ],
  });

  const manifest = JSON.parse(
    await readFile(path.join(directory, "transfer.manifest.json"), "utf8"),
  );
  assert.equal(manifest.kind, "treasury");
  assert.equal(manifest.chainId, 4);
  assert.equal(manifest.multisigAddress, "0xabc");
  assert.match(manifest.payloadSha256, /^[0-9a-f]{64}$/);
});

test("rejects an amount larger than u64", async (context) => {
  const directory = await tempDirectory(context);
  const result = await run(buildScript, [
    "transfer-apt",
    "--multisig-address", "0xabc",
    "--chain-id", "4",
    "--recipient", "0xdef",
    "--amount", "18446744073709551616",
    "--output", path.join(directory, "invalid.json"),
  ]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /must be a u64 decimal integer/);
});

test("rejects a zero-value Treasury transfer", async (context) => {
  const directory = await tempDirectory(context);
  const result = await run(buildScript, [
    "transfer-fa",
    "--multisig-address", "0xabc",
    "--chain-id", "4",
    "--metadata", "0xcafe",
    "--recipient", "0xdef",
    "--amount", "0",
    "--output", path.join(directory, "zero.json"),
  ]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /must be greater than zero/);
});

test("builds Localnet test-asset claim and rejects it on Devnet", async (context) => {
  const directory = await tempDirectory(context);
  const payload = path.join(directory, "claim-test-assets.json");
  const local = await run(buildScript, [
    "claim-test-assets",
    "--multisig-address", "0xabc",
    "--network", "local",
    "--chain-id", "4",
    "--output", payload,
  ]);

  assert.equal(local.status, 0, local.stderr);
  assert.deepEqual(JSON.parse(await readFile(payload, "utf8")), {
    function_id: "0xabc::test_faucet::claim",
    type_args: [],
    args: [],
  });
  const manifest = JSON.parse(
    await readFile(path.join(directory, "claim-test-assets.manifest.json"), "utf8"),
  );
  assert.equal(manifest.kind, "localnet-test");

  const devnet = await run(buildScript, [
    "claim-test-assets",
    "--multisig-address", "0xabc",
    "--network", "devnet",
    "--chain-id", "177",
    "--output", path.join(directory, "devnet.json"),
  ]);
  assert.equal(devnet.status, 2);
  assert.match(devnet.stderr, /restricted to Localnet/);
});

test("builds package publication payload with both named addresses bound to multisig", async (context) => {
  const directory = await tempDirectory(context);
  const executable = await fakeAptos(directory);
  const log = path.join(directory, "aptos.log");
  const payload = path.join(directory, "package.json");
  const result = await run(buildScript, [
    "package",
    "--multisig-address", "0xabc",
    "--network", "local",
    "--chain-id", "4",
    "--output", payload,
    "--skip-tests",
    "--allow-dirty",
  ], {
    ...process.env,
    APTOS_BIN: executable,
    FAKE_APTOS_LOG: log,
  });

  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(
    await readFile(path.join(directory, "package.manifest.json"), "utf8"),
  );
  assert.equal(manifest.kind, "package");
  assert.equal(manifest.functionId, "0x1::code::publish_package_txn");
  const invocation = await readFile(log, "utf8");
  assert.match(
    invocation,
    /aptos_clob_swap=0xabc,aptos_meme_launch_v2=0xabc/,
  );
  assert.doesNotMatch(invocation, /move test/);
});

test("approval dry run always previews payload verification before approval", async (context) => {
  const directory = await tempDirectory(context);
  const executable = await fakeAptos(directory);
  const log = path.join(directory, "aptos.log");
  const payload = path.join(directory, "fee.json");
  const build = await run(buildScript, [
    "claim-protocol-fee",
    "--multisig-address", "0xabc",
    "--chain-id", "4",
    "--launch-id", "7",
    "--output", payload,
  ]);
  assert.equal(build.status, 0, build.stderr);

  const result = await run(proposalScript, [
    "approve",
    "--manifest", path.join(directory, "fee.manifest.json"),
    "--sequence", "9",
    "--profile", "owner-2",
    "--profile-dir", path.join(directory, "owner-2"),
  ], {
    ...process.env,
    APTOS_BIN: executable,
    FAKE_APTOS_LOG: log,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dry run only\. No transaction was submitted/);
  const verifyIndex = result.stdout.indexOf("verify-proposal");
  const approveIndex = result.stdout.indexOf("multisig approve");
  assert.ok(verifyIndex >= 0);
  assert.ok(approveIndex > verifyIndex);
  assert.match(result.stdout, /--sequence-number 9/);
});

test("proposal helper rejects a payload changed after review", async (context) => {
  const directory = await tempDirectory(context);
  const executable = await fakeAptos(directory);
  const log = path.join(directory, "aptos.log");
  const payload = path.join(directory, "market.json");
  const build = await run(buildScript, [
    "set-market",
    "--multisig-address", "0xabc",
    "--chain-id", "4",
    "--market-id", "3",
    "--enabled", "false",
    "--output", payload,
  ]);
  assert.equal(build.status, 0, build.stderr);
  await writeFile(payload, "{}\n");

  const result = await run(proposalScript, [
    "propose",
    "--manifest", path.join(directory, "market.manifest.json"),
    "--profile", "owner-1",
    "--profile-dir", path.join(directory, "owner-1"),
  ], {
    ...process.env,
    APTOS_BIN: executable,
    FAKE_APTOS_LOG: log,
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Payload SHA-256 mismatch/);
});

test("execute submission verifies payload, queue head, and executable state", async (context) => {
  const directory = await tempDirectory(context);
  const executable = await fakeAptos(directory);
  const log = path.join(directory, "aptos.log");
  const payload = path.join(directory, "execute.json");
  const restUrl = await mockMultisigNode(context);
  const build = await run(buildScript, [
    "set-creation",
    "--multisig-address", "0xabc",
    "--network", "local",
    "--rest-url", restUrl,
    "--chain-id", "4",
    "--enabled", "false",
    "--output", payload,
  ]);
  assert.equal(build.status, 0, build.stderr);

  const profileDirectory = path.join(directory, "owner-1");
  await mkdir(path.join(profileDirectory, ".aptos"), { recursive: true });
  await writeFile(path.join(profileDirectory, ".aptos/config.yaml"), "profiles: {}\n");
  const result = await run(proposalScript, [
    "execute",
    "--manifest", path.join(directory, "execute.manifest.json"),
    "--sequence", "9",
    "--profile", "owner-1",
    "--profile-dir", profileDirectory,
    "--submit",
  ], {
    ...process.env,
    APTOS_BIN: executable,
    FAKE_APTOS_LOG: log,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Verifying reviewed payload/);
  assert.match(result.stdout, /Submitting one Owner operation/);
  const invocations = await readFile(log, "utf8");
  const verifyIndex = invocations.indexOf("verify-proposal");
  const executeIndex = invocations.indexOf("multisig execute ");
  assert.ok(verifyIndex >= 0);
  assert.ok(executeIndex > verifyIndex);
});
