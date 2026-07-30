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
const devnetAudit = fileURLToPath(
  new URL("../../scripts/devnet-audit.sh", import.meta.url),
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
  assert.match(result.stdout, /--skip-audit/);
  assert.match(result.stdout, /explicitly unaudited/i);
  assert.match(result.stdout, /creation remains closed/i);
});

test("provides one fail-closed Devnet audit preparation and verification entrypoint", async () => {
  const result = await run(devnetAudit);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /prepare/);
  assert.match(result.stdout, /verify/);
  assert.match(result.stdout, /--report/);
  assert.match(result.stdout, /never fills or signs an audit decision/i);
  assert.match(result.stdout, /no skip-audit option/i);

  const source = await readFile(devnetAudit, "utf8");
  const manifest = source.indexOf("build-meme-v2-audit-manifest.js");
  const handoff = source.indexOf("prepare-meme-v2-audit-handoff.js");
  const reportDigest = source.indexOf('report_hash="$(sha256_file "$AUDIT_REPORT")"');
  const admission = source.indexOf("check-meme-v2-canary-admission.js");
  const preflight = source.indexOf('"$SCRIPT_DIR/devnet-release.sh"');

  assert.ok(manifest >= 0);
  assert.ok(manifest < handoff);
  assert.ok(reportDigest > handoff);
  assert.ok(reportDigest < admission);
  assert.ok(admission < preflight);
});

test("Devnet audit verification requires the independent report bytes", async () => {
  const result = await run(devnetAudit, ["verify"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /requires --report/);
});

test("Devnet audit verification explains a missing example report", async () => {
  const missingReport = `/tmp/meme-v2-audit-report-${process.pid}-missing.pdf`;
  const result = await run(devnetAudit, ["verify", "--report", missingReport]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Independent audit report not found/);
  assert.match(
    result.stderr,
    /real report file returned by the\s+independent auditor/,
  );
  assert.match(result.stderr, /only an example/);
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
  assert.match(source, /release_mode="devnet-canary"/);
  assert.match(source, /auditSkipped: \$auditSkipped/);
});

test("propagates an explicit unaudited release without dropping other gates", async () => {
  const source = await readFile(devnetRelease, "utf8");

  assert.match(source, /publish_audit_args\+=\(--skip-audit\)/);
  assert.match(source, /release_mode="devnet-unaudited"/);
  assert.match(source, /--canary-config "\$CANARY_CONFIG_FILE"/);
  assert.doesNotMatch(
    source,
    /publish_audit_args=\(--canary-config "\$CANARY_CONFIG_FILE"\)/,
  );
  assert.match(source, /"\$SCRIPT_DIR\/devnet-deploy\.sh" --check-only/);
  assert.match(source, /Step 4\/6: compiling, testing, and publishing/);
  assert.match(source, /Step 6\/6: release deployment verified/);
});

test("rejects runtime-only flags without selecting a runtime", async () => {
  const result = await run(devnetRelease, ["--port", "3300"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--port requires --start-host or --start-docker/);
});
