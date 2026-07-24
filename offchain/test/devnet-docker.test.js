import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import test from "node:test";

const project = fileURLToPath(new URL("../..", import.meta.url));
const dockerfile = readFileSync(`${project}/Dockerfile.devnet`, "utf8");
const compose = readFileSync(`${project}/compose.devnet.yaml`, "utf8");
const nginx = readFileSync(`${project}/docker/devnet-nginx.conf`, "utf8");
const backendEntrypoint = readFileSync(`${project}/docker/backend-entrypoint.sh`, "utf8");
const startScriptSource = readFileSync(`${project}/scripts/devnet-docker-start.sh`, "utf8");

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
  assert.match(backendEntrypoint, /chmod 0400/);
  assert.match(backendEntrypoint, /exec su node/);
  assert.doesNotMatch(dockerfile, /\.devnet|PRIVATE_KEY/);
});

test("keeps deployment and runtime credentials outside images", () => {
  assert.match(compose, /target: \/run\/config\/deployment\.json[\s\S]*read_only: true/);
  assert.match(compose, /NODE_API_KEY_FILE: \/run\/secrets\/node_api_key/);
  assert.match(compose, /profiles:\s*\n\s*- bot/);
  assert.match(compose, /target: \/run\/secrets\/bot\.env[\s\S]*read_only: true/);
  assert.match(compose, /healthcheck:\s*\n\s*disable: true/);
  assert.doesNotMatch(compose, /BOT_(MAKER|TAKER)_PRIVATE_KEY:/);
  assert.match(startScriptSource, /compose logs --tail=150 backend frontend/);
});

test("proxies frontend API traffic to the private backend service", () => {
  assert.match(compose, /\$\{APP_PORT:-3300\}:80/);
  assert.match(nginx, /location \/v1\//);
  assert.match(nginx, /proxy_pass http:\/\/backend:3000/);
  assert.match(nginx, /try_files \$uri \$uri\/ \/index\.html/);
});

test("prevents pulls and builds when no-build mode is selected", () => {
  assert.match(startScriptSource, /compose_args\+=\(--no-build --pull never\)/);
});

test("starts Docker without optional arguments on Bash 3.2", async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "aptos-clob-docker-deploy-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(`${project}/scripts/devnet-docker-deploy.sh`, `${root}/devnet-docker-deploy.sh`);
  writeFileSync(`${root}/devnet-redeploy.sh`, "#!/usr/bin/env bash\nexit 0\n");
  writeFileSync(
    `${root}/devnet-docker-start.sh`,
    "#!/usr/bin/env bash\nprintf 'start-args:%s\\n' \"$#\"\n",
  );
  for (const name of [
    "devnet-docker-deploy.sh",
    "devnet-redeploy.sh",
    "devnet-docker-start.sh",
  ]) {
    chmodSync(`${root}/${name}`, 0o700);
  }

  const result = await new Promise((resolve, reject) => {
    const child = spawn(`${root}/devnet-docker-deploy.sh`, []);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /start-args:0/);
});

for (const [script, expectation] of [
  ["devnet-docker-deploy.sh", /Publish Aptos CLOB Swap to Devnet/],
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
