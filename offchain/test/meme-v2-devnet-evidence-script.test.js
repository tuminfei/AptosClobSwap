import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../scripts/build-meme-v2-devnet-evidence.js", import.meta.url),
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

test("documents a read-only Devnet evidence workflow", async () => {
  const result = await run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Operator run record with observations and 16 hashes/);
  assert.match(result.stdout, /never loads an Aptos private key/);
  assert.match(result.stdout, /Local preflight must pass/);
  assert.match(result.stdout, /Operator run record/);
});

test("rejects an ineligible audit before any Devnet request", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-evidence-"));
  try {
    const config = {
      policy: "devnet-canary-v1",
      templateId: "9001",
      launch: {
        enabled: true,
        fixedSupply: "100000000000",
        decimals: "8",
        virtualAptReserve: "10000000",
        graduationAptThreshold: "5000000",
        curveFeeBps: "100",
        creatorFeeShareBps: "2000",
      },
      graduation: {
        priceScale: "100000000",
        sizeScale: "100000000",
        tickSize: "10",
        lotSize: "100",
        takerFeeBps: "30",
        liquidityBps: "7000",
        orderStepBps: "100",
        orderCountPerSide: "2",
      },
    };
    const configBytes = Buffer.from(`${JSON.stringify(config)}\n`);
    const configHash = createHash("sha256").update(configBytes).digest("hex");
    const files = {
      deployment: {
        network: "devnet",
        chainId: 243,
        deploymentMode: "devnet-canary",
        canaryPolicy: "devnet-canary-v1",
        canaryConfigSha256: configHash,
        restUrl: "http://127.0.0.1:1/v1",
      },
      audit: {
        gitCommit: "a".repeat(40),
        scopeDirty: true,
        releaseEligible: false,
        automatedGates: { sensitiveMoveCallers: { status: "pass" } },
      },
      run: {
        gitCommit: "a".repeat(40),
        transactions: [],
      },
    };
    const paths = {
      deployment: path.join(directory, "deployment.json"),
      audit: path.join(directory, "audit.json"),
      config: path.join(directory, "config.json"),
      run: path.join(directory, "run.json"),
    };
    await Promise.all([
      writeFile(paths.deployment, `${JSON.stringify(files.deployment)}\n`),
      writeFile(paths.audit, `${JSON.stringify(files.audit)}\n`),
      writeFile(paths.config, configBytes),
      writeFile(paths.run, `${JSON.stringify(files.run)}\n`),
    ]);

    const result = await run([
      "--deployment", paths.deployment,
      "--audit-manifest", paths.audit,
      "--canary-config", paths.config,
      "--run", paths.run,
    ]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /audit manifest must be clean/);
    assert.doesNotMatch(result.stderr, /fetch|ECONNREFUSED/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
