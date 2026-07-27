import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const recovery = fileURLToPath(
  new URL("../../scripts/meme-v2-recovery.sh", import.meta.url),
);
const rebuild = fileURLToPath(
  new URL("../../scripts/meme-v2-rebuild-index.sh", import.meta.url),
);
const localLaunchDrill = fileURLToPath(
  new URL("../../scripts/test-local-meme-recovery.sh", import.meta.url),
);

function run(script, args) {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", [script, ...args]);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("documents read-only recovery defaults and exact write confirmation", async () => {
  const result = await run(recovery, ["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /status\|contain\|recover/);
  assert.match(result.stdout, /<action>:<module-address>/);
  assert.match(result.stdout, /creation remains closed/);
});

test("requires explicit backend restart confirmation before Docker access", async () => {
  const result = await run(rebuild, ["--restart-backend"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /requires --confirm restart-backend/);
});

test("orders containment and recovery operations conservatively", () => {
  const source = readFileSync(recovery, "utf8");
  assert.match(source, /LAUNCH_IDS\[@\]\+"\$\{LAUNCH_IDS\[@\]\}"/);
  assert.match(source, /\.controllerAddress \/\/ \.meme\.controllerAddress/);
  const closeCreation = source.indexOf(
    'meme_config::set_creation_enabled" "bool:false"',
  );
  const revokeAdapter = source.indexOf(
    '"address:$CONTROLLER_ADDRESS" "bool:false"',
  );
  const pauseLaunch = source.indexOf(
    'meme_launchpad::set_emergency_paused"',
  );
  const pauseMarket = source.indexOf(
    'swap_market_registry::set_market_enabled"',
  );
  assert.ok(closeCreation < revokeAdapter);
  assert.ok(revokeAdapter < pauseLaunch);
  assert.ok(pauseLaunch < pauseMarket);

  const recoverBranch = source.indexOf(
    'elif [[ "$ACTION" == "recover" ]]',
  );
  const enableCreation = source.lastIndexOf(
    'meme_config::set_creation_enabled" "bool:true"',
  );
  assert.ok(enableCreation > recoverBranch);
  assert.match(source, /if \[\[ "\$ENABLE_CREATION" == "1" \]\]/);
});

test("rebuild script restarts only the backend and requires post-check evidence", () => {
  const source = readFileSync(rebuild, "utf8");
  assert.match(source, /compose restart backend/);
  assert.doesNotMatch(source, /restart frontend|restart bot/);
  assert.match(source, /AFTER=.*check_command/);
  assert.match(source, /meme-v2-index-rebuild\.json/);
});

test("documents the Localnet Launch recovery state path and cleanup", async () => {
  const result = await run(localLaunchDrill, ["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /1 -> 6 -> 1/);
  assert.match(result.stdout, /failure trap restores operational controls/);

  const source = readFileSync(localLaunchDrill, "utf8");
  assert.match(source, /cleanup\(\)/);
  assert.match(source, /--enable-creation/);
  assert.match(source, /EINTEGRATOR_NOT_AUTHORIZED/);
  assert.match(source, /statePath: \["0", "1", "6", "1", "2", "2", "4"\]/);
  const contain = source.indexOf('--action contain');
  const failedGraduation = source.indexOf('GRADUATION_FAILURE_OUTPUT=');
  const recoverAuthorization = source.indexOf(
    'Recovering Adapter authorization while creation remains closed',
  );
  const successfulGraduation = source.indexOf(
    'graduate_after_authorization_recovery',
  );
  const enableCreation = source.lastIndexOf('--enable-creation');
  assert.ok(contain < failedGraduation);
  assert.ok(failedGraduation < recoverAuthorization);
  assert.ok(recoverAuthorization < successfulGraduation);
  assert.ok(successfulGraduation < enableCreation);
});
