import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const script = fileURLToPath(new URL("../../scripts/create-test-market.sh", import.meta.url));
const commonArgs = [
  "--dry-run",
  "--deployment", path.join(path.dirname(script), "missing-deployment.json"),
  "--module-address", "0xcafe",
  "--rest-url", "http://127.0.0.1:8080/v1",
  "--profile", "test-deployer",
];

test("builds precision-safe transactions for multiple test markets", () => {
  const output = execFileSync(script, [
    ...commonArgs,
    "--name", "Batch Test Token",
    "--symbol", "BTT",
    "--decimals", "6",
    "--supply", "5000000",
    "--price-step", "0.0001",
    "--size-step", "0.01",
    "--count", "3",
  ], { encoding: "utf8" });

  assert.equal((output.match(/DRY RUN:/g) ?? []).length, 3);
  assert.match(output, /token_factory::create_token_and_apt_market/);
  assert.doesNotMatch(output, /token_factory::publish_token/);
  assert.match(output, /u64:5000000000000/);
  assert.match(output, /u64:1000000/);
  assert.match(output, /u64:10000/);
  assert.match(output, /string:BTT1/);
  assert.match(output, /string:BTT3/);
  assert.match(output, /No transactions were submitted/);
});

test("rejects unsupported token precision before submission", () => {
  const result = spawnSync(script, [
    ...commonArgs,
    "--decimals", "19",
  ], { encoding: "utf8" });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /between 0 and 18/);
});

test("builds separate token and market transactions in split mode", () => {
  const output = execFileSync(script, [
    ...commonArgs,
    "--name", "Split Test Token",
    "--symbol", "STT",
    "--creation-mode", "split",
  ], { encoding: "utf8" });

  assert.equal((output.match(/DRY RUN:/g) ?? []).length, 2);
  assert.match(output, /token_factory::create_token(?:\s|\\)/);
  assert.match(output, /token_factory::create_apt_market/);
  assert.match(output, /u64:\\<new-token-id\\>/);
  assert.doesNotMatch(output, /token_factory::create_token_and_apt_market/);
});

test("rejects an unsupported creation mode", () => {
  const result = spawnSync(script, [
    ...commonArgs,
    "--creation-mode", "partial",
  ], { encoding: "utf8" });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /combined or split/);
});
