import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { JsonStateStore, runPeriodicWorker } from "../bot/runtime.js";

test("atomically persists identity-bound Bot state without keys", async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "aptos-bot-state-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "state.json");
  const store = new JsonStateStore(file, { moduleAddress: "0xcafe" });
  await store.save({ launchId: "7", inventory: "100" });

  assert.deepEqual(
    await store.load({ launchId: null, inventory: "0" }),
    { moduleAddress: "0xcafe", launchId: "7", inventory: "100" },
  );
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const otherDeployment = new JsonStateStore(file, { moduleAddress: "0xbeef" });
  assert.deepEqual(
    await otherDeployment.load({ launchId: null }),
    { launchId: null },
  );
});

test("runs a bounded periodic worker without sleeping after its last cycle", async () => {
  const cycles = [];
  await runPeriodicWorker({
    intervalMs: 1,
    maxCycles: 3,
    isStopping: () => false,
    runCycle: async (cycle) => cycles.push(cycle),
  });
  assert.deepEqual(cycles, [1, 2, 3]);
});
