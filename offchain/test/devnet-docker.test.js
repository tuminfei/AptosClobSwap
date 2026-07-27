import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import test from "node:test";

const project = fileURLToPath(new URL("../..", import.meta.url));
const dockerfile = readFileSync(`${project}/Dockerfile.devnet`, "utf8");
const compose = readFileSync(`${project}/compose.devnet.yaml`, "utf8");
const nginx = readFileSync(`${project}/docker/devnet-nginx.conf`, "utf8");
const backendEntrypoint = readFileSync(`${project}/docker/backend-entrypoint.sh`, "utf8");
const startScriptSource = readFileSync(`${project}/scripts/devnet-docker-start.sh`, "utf8");
const verifyScriptSource = readFileSync(`${project}/scripts/devnet-docker-verify.sh`, "utf8");

function runScript(name, args = ["--help"]) {
  return new Promise((resolve, reject) => {
    const child = spawn(`${project}/scripts/${name}`, args);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("builds separate frontend and backend Devnet image targets", () => {
  assert.match(dockerfile, /FROM \$\{NODE_IMAGE\} AS backend/);
  assert.match(dockerfile, /FROM nginx:[^\s]+ AS frontend/);
  assert.match(dockerfile, /ENTRYPOINT \["\/usr\/local\/bin\/backend-entrypoint"\]/);
  assert.match(dockerfile, /COPY offchain\/scripts \.\/scripts/);
  assert.match(backendEntrypoint, /chmod 0400/);
  assert.match(backendEntrypoint, /exec su node/);
  assert.match(backendEntrypoint, /prepare_projection_database/);
  assert.match(backendEntrypoint, /chown node:node "\$database_dir"/);
  assert.match(backendEntrypoint, /meme-projection\.sqlite/);
  assert.doesNotMatch(dockerfile, /\.devnet|PRIVATE_KEY/);
});

test("keeps deployment and runtime credentials outside images", () => {
  assert.match(compose, /target: \/run\/config\/deployment\.json[\s\S]*read_only: true/);
  assert.match(compose, /NODE_API_KEY_FILE: \/run\/secrets\/node_api_key/);
  assert.match(compose, /\$\{APP_BIND_ADDRESS:-0\.0\.0\.0\}:\$\{APP_PORT:-3300\}:80/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /max-size: "10m"/);
  assert.match(compose, /profiles:\s*\n\s*- bot/);
  assert.match(compose, /target: \/run\/secrets\/bot\.env[\s\S]*read_only: true/);
  assert.match(compose, /healthcheck:\s*\n\s*disable: true/);
  assert.doesNotMatch(compose, /BOT_(MAKER|TAKER)_PRIVATE_KEY:/);
  assert.match(startScriptSource, /compose logs --tail=150 backend frontend/);
});

test("persists the lightweight CLOB and Meme projections in a Docker volume", () => {
  assert.match(
    compose,
    /PROJECTION_SQLITE_PATH: \/app\/offchain\/state\/projections\.sqlite/,
  );
  assert.match(compose, /projection_state:\/app\/offchain\/state/);
  assert.match(compose, /\nvolumes:[\s\S]*\n\s+projection_state:/);
});

test("proxies frontend API traffic to the private backend service", () => {
  assert.match(compose, /\$\{APP_PORT:-3300\}:80/);
  assert.match(nginx, /location \/v1\//);
  assert.match(nginx, /proxy_pass http:\/\/backend:3000/);
  assert.match(nginx, /try_files \$uri \$uri\/ \/index\.html/);
});

test("verifies closed Meme creation and restored Adapter authorization", () => {
  assert.match(verifyScriptSource, /meme_launchpad/);
  assert.match(verifyScriptSource, /meme_config::creation_enabled/);
  assert.match(
    verifyScriptSource,
    /meme_market_adapter::is_integrator_authorized/,
  );
  assert.match(verifyScriptSource, /creation_enabled.*false/);
  assert.match(verifyScriptSource, /adapter_authorized.*true/);
});

test("prevents pulls and builds when no-build mode is selected", () => {
  assert.match(startScriptSource, /compose_args\+=\(--no-build --pull never\)/);
});

for (const [script, expectation] of [
  ["devnet-docker-start.sh", /frontend and backend with Docker Compose/],
  ["devnet-docker-stop.sh", /optional Bot/],
  ["devnet-docker-verify.sh", /Verify the Devnet contract/],
]) {
  test(`${script} exposes an operational help contract`, async () => {
    const result = await runScript(script);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, expectation);
  });
}
