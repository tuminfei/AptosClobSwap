import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildMemeV2CanaryRun,
  inspectMemeV2CanaryRunBindings,
  writeNewMemeV2CanaryRun,
} from "../src/meme-v2-canary-run.js";
import {
  REQUIRED_CANARY_TRANSACTIONS,
} from "../src/meme-v2-release-acceptance.js";

const moduleAddress = `0x${"1".repeat(64)}`;
const controllerAddress = `0x${"2".repeat(64)}`;
const actors = [`0x${"3".repeat(64)}`, `0x${"4".repeat(64)}`];

function fixture() {
  const auditManifest = {
    gitCommit: "a".repeat(40),
    scope: { sourceBundleSha256: "b".repeat(64) },
  };
  const auditManifestBytes = Buffer.from(`${JSON.stringify(auditManifest)}\n`);
  const canaryConfigBytes = Buffer.from('{"policy":"devnet-canary-v1"}\n');
  const admission = {
    pass: true,
    canaryPolicy: "devnet-canary-v1",
    templateId: "9001",
    auditedGitCommit: auditManifest.gitCommit,
    sourceBundleSha256: auditManifest.scope.sourceBundleSha256,
    auditManifestSha256: createHash("sha256")
      .update(auditManifestBytes)
      .digest("hex"),
    auditAttestationSha256: "c".repeat(64),
    findingsRegisterSha256: "d".repeat(64),
    canaryConfigSha256: createHash("sha256")
      .update(canaryConfigBytes)
      .digest("hex"),
  };
  const deployment = {
    network: "devnet",
    chainId: 243,
    ledgerVersion: "12345",
    moduleAddress,
    clobAddress: moduleAddress,
    memeAddress: moduleAddress,
    controllerAddress,
    templateId: "9001",
    deploymentMode: "devnet-canary",
    canaryPolicy: "devnet-canary-v1",
    canaryConfigSha256: admission.canaryConfigSha256,
    creationEnabled: false,
  };
  return {
    admission,
    deployment,
    actors,
    preparedAt: "2026-07-27T10:00:00Z",
    auditManifest,
    auditManifestBytes,
    canaryConfigBytes,
  };
}

test("builds a schema-v2 run record bound to audit and deployment identity", () => {
  const input = fixture();
  const report = buildMemeV2CanaryRun(input);

  assert.equal(report.pass, true);
  assert.equal(report.run.schemaVersion, 2);
  assert.equal(report.run.gitCommit, input.auditManifest.gitCommit);
  assert.equal(report.run.bindings.moduleAddress, moduleAddress);
  assert.equal(
    report.run.bindings.auditAttestationSha256,
    input.admission.auditAttestationSha256,
  );
  assert.match(report.run.bindings.actorSetSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(
    report.run.transactions.map(({ scenario }) => scenario),
    REQUIRED_CANARY_TRANSACTIONS,
  );
  assert.equal(report.run.startedAt, "PENDING");
});

test("blocks open creation, deployment drift, and duplicate actors", () => {
  const input = fixture();
  input.deployment.creationEnabled = true;
  input.deployment.canaryConfigSha256 = "0".repeat(64);
  input.actors = [actors[0], actors[0]];

  const report = buildMemeV2CanaryRun(input);
  assert.equal(report.pass, false);
  const violations = report.violations.join("\n");
  assert.match(violations, /deployment.creationEnabled must equal false/);
  assert.match(violations, /deployment.canaryConfigSha256/);
  assert.match(violations, /at least two unique/);
});

test("detects run binding changes before Devnet evidence requests", () => {
  const input = fixture();
  const prepared = buildMemeV2CanaryRun(input);
  prepared.run.bindings.controllerAddress = `0x${"9".repeat(64)}`;
  prepared.run.bindings.canaryConfigSha256 = "0".repeat(64);
  prepared.run.actors[0] = `0x${"8".repeat(64)}`;

  const report = inspectMemeV2CanaryRunBindings({
    run: prepared.run,
    deployment: input.deployment,
    auditManifest: input.auditManifest,
    auditManifestBytes: input.auditManifestBytes,
    canaryConfigBytes: input.canaryConfigBytes,
  });
  assert.equal(report.pass, false);
  assert.match(report.violations.join("\n"), /controllerAddress/);
  assert.match(report.violations.join("\n"), /canaryConfigSha256/);
  assert.match(report.violations.join("\n"), /actorSetSha256/);
});

test("writes an owner-only run record once and refuses replacement", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-canary-run-"));
  const output = path.join(directory, "run.json");
  try {
    const run = buildMemeV2CanaryRun(fixture()).run;
    await writeNewMemeV2CanaryRun(output, run);
    const mode = (await stat(output)).mode & 0o777;
    assert.equal(mode, 0o600);
    assert.equal(JSON.parse(await readFile(output, "utf8")).schemaVersion, 2);
    await assert.rejects(
      writeNewMemeV2CanaryRun(output, run),
      (error) => error?.code === "EEXIST",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
