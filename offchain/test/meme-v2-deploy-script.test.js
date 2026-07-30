import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("../../scripts/meme-v2-deploy.sh", import.meta.url),
);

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

function validConfig() {
  return {
    templateId: "7",
    launch: {
      enabled: true,
      fixedSupply: "1000000",
      decimals: "8",
      virtualAptReserve: "50000",
      graduationAptThreshold: "500000",
      curveFeeBps: "100",
      creatorFeeShareBps: "2000",
    },
    graduation: {
      priceScale: "100000000",
      sizeScale: "100000000",
      tickSize: "10",
      lotSize: "100",
      takerFeeBps: "30",
      liquidityBps: "8000",
      orderStepBps: "100",
      orderCountPerSide: "4",
    },
  };
}

test("documents one package profile and the explicit creation gate", async () => {
  const result = await runScript(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--profile/);
  assert.doesNotMatch(result.stdout, /--meme-profile/);
  assert.match(result.stdout, /one Move package at one address/);
  assert.match(result.stdout, /--enable-creation/);
  assert.match(result.stdout, /--canary/);
  assert.match(result.stdout, /--skip-audit/);
  assert.match(result.stdout, /--audit-attestation/);
  assert.match(result.stdout, /--audit-findings/);
  assert.match(result.stdout, /no implicit defaults/i);
});

test("restricts skip-audit to a Devnet canary write", async () => {
  const result = await runScript(["--skip-audit"]);

  assert.equal(result.status, 2);
  assert.match(
    result.stderr,
    /supported only with --network devnet --canary/,
  );

  const source = readFileSync(script, "utf8");
  assert.match(source, /deployment_mode="devnet-canary-unaudited"/);
  assert.match(source, /auditSkipped: \$auditSkipped/);
});

test("rejects canary mode outside Devnet before profile or network work", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-canary-network-"));
  const configPath = path.join(root, "config.json");
  const config = validConfig();
  config.policy = "devnet-canary-v1";
  config.templateId = "9001";
  config.graduation.orderCountPerSide = "2";
  writeFileSync(configPath, JSON.stringify(config));

  const result = await runScript(["--canary", "--config", configPath]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /supported only with --network devnet/);
});

test("rejects a Devnet canary above the APT exposure ceiling", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-canary-limit-"));
  const configPath = path.join(root, "config.json");
  const config = validConfig();
  config.policy = "devnet-canary-v1";
  config.templateId = "9001";
  config.launch.graduationAptThreshold = "10000001";
  config.graduation.orderCountPerSide = "2";
  writeFileSync(configPath, JSON.stringify(config));

  const result = await runScript([
    "--network", "devnet",
    "--canary",
    "--config", configPath,
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /canary policy failed.*graduationAptThreshold/);
});

test("blocks Devnet canary before profile or network access without audit approval", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-canary-audit-"));
  const configPath = path.join(root, "config.json");
  const config = validConfig();
  config.policy = "devnet-canary-v1";
  config.templateId = "9001";
  config.graduation.orderCountPerSide = "2";
  writeFileSync(configPath, JSON.stringify(config));

  const result = await runScript([
    "--network", "devnet",
    "--canary",
    "--config", configPath,
    "--audit-attestation", path.join(root, "missing-attestation.json"),
    "--profile-dir", path.join(root, "missing-profile"),
  ], { ...process.env, APTOS_BIN: "/usr/bin/true" });

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /canary admission failed before network or signer access/i,
  );
  assert.doesNotMatch(result.stderr, /Package profile config not found/);
  assert.doesNotMatch(result.stderr, /Unable to reach Aptos REST endpoint/);
});

test("rejects imprecise numeric JSON before profile or network work", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-deploy-invalid-"));
  const configPath = path.join(root, "config.json");
  const config = validConfig();
  config.launch.fixedSupply = 1_000_000;
  writeFileSync(configPath, JSON.stringify(config));

  const result = await runScript([
    "--config", configPath,
    "--profile-dir", path.join(root, "missing-profile"),
  ]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Invalid Meme V2 config/);
  assert.doesNotMatch(result.stderr, /profile config not found/);
});

test("rejects decimal strings larger than u64", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-deploy-u64-"));
  const configPath = path.join(root, "config.json");
  const config = validConfig();
  config.launch.fixedSupply = "18446744073709551616";
  writeFileSync(configPath, JSON.stringify(config));

  const result = await runScript([
    "--config", configPath,
    "--profile-dir", path.join(root, "missing-profile"),
  ]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Invalid Meme V2 config/);
});

test("rejects a disabled template before submitting deployment transactions", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-deploy-disabled-"));
  const configPath = path.join(root, "config.json");
  const config = validConfig();
  config.launch.enabled = false;
  writeFileSync(configPath, JSON.stringify(config));

  const result = await runScript([
    "--config", configPath,
    "--profile-dir", path.join(root, "missing-profile"),
  ]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Invalid Meme V2 config/);
});

test("accepts an explicit bounded config before checking profiles", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "meme-v2-deploy-valid-"));
  const configPath = path.join(root, "config.json");
  writeFileSync(configPath, JSON.stringify(validConfig()));

  const result = await runScript([
    "--config", configPath,
    "--profile-dir", path.join(root, "missing-profile"),
  ], { ...process.env, APTOS_BIN: "/usr/bin/true" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Package profile config not found/);
  assert.doesNotMatch(result.stderr, /Invalid Meme V2 config/);
});

test("compiles and publishes the combined package once before enabling creation", () => {
  const source = readFileSync(script, "utf8");
  assert.equal(
    source.match(/publish_package \\\n\s+"\$CLOB_DIR"/g)?.length,
    1,
  );
  assert.doesNotMatch(source, /MEME_DIR|MEME_PROFILE/);
  assert.ok(
    source.indexOf('"${gate_command[@]}"')
      < source.indexOf('set_creation_enabled" "bool:true"'),
  );
  assert.match(source, /canaryConfigSha256/);
  assert.match(source, /--template-config/);
  assert.ok(
    source.indexOf("check-meme-v2-canary-admission.js")
      < source.indexOf('ledger_info="$(curl'),
  );
  assert.ok(
    source.indexOf("check-meme-v2-canary-admission.js")
      < source.indexOf("publish_package()"),
  );
});
