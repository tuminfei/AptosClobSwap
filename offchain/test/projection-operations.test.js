import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ClobSqliteStore } from "../src/clob-sqlite-store.js";
import { MemeSqliteStore } from "../src/meme-sqlite-store.js";
import { buildProjectionHealth } from "../src/projection-health.js";
import { inspectProjectionDatabase } from "../src/projection-sqlite-inspector.js";
import {
  backupProjectionDatabase,
  compactProjectionDatabase,
  defaultProjectionBackupFile,
  restoreProjectionDatabase,
} from "../src/projection-sqlite-operations.js";

const MODULE = "0xcafe";
const backupScript = fileURLToPath(
  new URL("../scripts/backup-projection-sqlite.js", import.meta.url),
);
const compactScript = fileURLToPath(
  new URL("../scripts/compact-projection-sqlite.js", import.meta.url),
);
const inspectScript = fileURLToPath(
  new URL("../scripts/inspect-projection-sqlite.js", import.meta.url),
);
const restoreScript = fileURLToPath(
  new URL("../scripts/restore-projection-sqlite.js", import.meta.url),
);
const serverScript = fileURLToPath(new URL("../src/server.js", import.meta.url));

function temporaryDatabase(context) {
  const directory = mkdtempSync(path.join(tmpdir(), "projection-operations-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "projections.sqlite");
}

async function availablePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve, reject) => {
    probe.close((error) => error ? reject(error) : resolve());
  });
  return port;
}

test("builds disabled, idle, and initialized projection health", () => {
  assert.deepEqual(buildProjectionHealth({ enabled: false }), {
    enabled: false,
  });
  assert.deepEqual(buildProjectionHealth({ enabled: true }), {
    enabled: true,
    clob: { state: "idle" },
    meme: { state: "idle" },
  });
  assert.deepEqual(buildProjectionHealth({
    enabled: true,
    clobStore: { status: () => ({ state: "ready", ledgerVersion: "20" }) },
    memeStore: { status: () => ({ state: "empty", ledgerVersion: null }) },
  }), {
    enabled: true,
    clob: { state: "ready", ledgerVersion: "20" },
    meme: { state: "empty", ledgerVersion: null },
  });
});

test("inspects both projection processors and exposes a JSON CLI", (context) => {
  const filename = temporaryDatabase(context);
  const clobStore = new ClobSqliteStore({
    filename,
    processorName: "clob:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  clobStore.save({
    ledgerVersion: "20",
    nextVersion: "21",
    lastContractVersion: "20",
    hasSynced: true,
    ordersByMarket: [["0", [["7", {
      orderId: "7",
      version: "20",
      price: "190",
      size: "100",
    }]]]],
    tradesByMarket: [["0", []]],
  });
  const memeStore = new MemeSqliteStore({
    filename,
    processorName: "meme-v2:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  memeStore.save({
    ledgerVersion: "22",
    nextVersion: "23",
    lastContractVersion: "22",
    hasSynced: true,
    launches: [["0", { launchId: "0", symbol: "MEME" }]],
    tradesByLaunch: [["0", []]],
    processedEvents: ["22:0"],
  });
  memeStore.close();
  clobStore.close();

  const report = inspectProjectionDatabase(filename);
  assert.equal(report.integrity, "ok");
  assert.equal(report.journalMode, "wal");
  assert.ok(report.storage.pageSizeBytes > 0);
  assert.ok(report.storage.pageCount > 0);
  assert.equal(
    report.storage.usedBytes + report.storage.reclaimableBytes,
    report.storage.pageCount * report.storage.pageSizeBytes,
  );
  assert.equal(report.processors.clob[0].ledgerVersion, "20");
  assert.equal(report.processors.meme[0].ledgerVersion, "22");
  assert.deepEqual(report.counts, {
    clobMarkets: 1,
    clobOrders: 1,
    clobTrades: 0,
    memeLaunches: 1,
    memeTrades: 0,
    memeEvents: 1,
  });

  const result = spawnSync(
    process.execPath,
    [inspectScript, "--file", filename, "--json"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).counts, report.counts);
});

test("creates a verified online backup and archives the replaced database", async (context) => {
  const filename = temporaryDatabase(context);
  const backupFilename = path.join(path.dirname(filename), "backup.sqlite");
  const rollbackFilename = path.join(path.dirname(filename), "rollback.sqlite");
  const clobStore = new ClobSqliteStore({
    filename,
    processorName: "clob:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  clobStore.save({
    ledgerVersion: "20",
    nextVersion: "21",
    lastContractVersion: "20",
    hasSynced: true,
    ordersByMarket: [["0", [["7", {
      orderId: "7",
      version: "20",
      price: "190",
      size: "100",
    }]]]],
    tradesByMarket: [["0", []]],
  });

  const backupResult = await backupProjectionDatabase({
    sourceFilename: filename,
    destinationFilename: backupFilename,
  });
  assert.equal(backupResult.report.integrity, "ok");
  assert.equal(backupResult.report.counts.clobOrders, 1);
  assert.ok(backupResult.pages > 0);

  clobStore.save({
    ledgerVersion: "21",
    nextVersion: "22",
    lastContractVersion: "21",
    hasSynced: true,
    ordersByMarket: [["0", [
      ["7", { orderId: "7", version: "20", price: "190", size: "100" }],
      ["8", { orderId: "8", version: "21", price: "200", size: "50" }],
    ]]],
    tradesByMarket: [["0", []]],
  });
  clobStore.close();
  assert.equal(inspectProjectionDatabase(filename).counts.clobOrders, 2);

  assert.throws(
    () => restoreProjectionDatabase({
      backupFilename,
      targetFilename: filename,
      rollbackFilename,
    }),
    /stop the backend/,
  );
  const restored = restoreProjectionDatabase({
    backupFilename,
    targetFilename: filename,
    rollbackFilename,
    confirmedStopped: true,
  });
  assert.equal(restored.report.integrity, "ok");
  assert.equal(restored.report.counts.clobOrders, 1);
  assert.equal(restored.rollback, rollbackFilename);
  assert.equal(inspectProjectionDatabase(rollbackFilename).counts.clobOrders, 2);
  assert.equal(inspectProjectionDatabase(backupFilename).counts.clobOrders, 1);
});

test("exposes guarded backup and restore CLIs", (context) => {
  const filename = temporaryDatabase(context);
  const backupFilename = path.join(path.dirname(filename), "cli-backup.sqlite");
  const store = new MemeSqliteStore({
    filename,
    processorName: "meme-v2:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  store.save({
    ledgerVersion: "22",
    nextVersion: "23",
    lastContractVersion: "22",
    hasSynced: true,
    launches: [["0", { launchId: "0", symbol: "MEME" }]],
    tradesByLaunch: [["0", []]],
    processedEvents: ["22:0"],
  });
  store.close();

  const backupResult = spawnSync(
    process.execPath,
    [
      backupScript,
      "--file", filename,
      "--output", backupFilename,
      "--json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(backupResult.status, 0, backupResult.stderr);
  assert.equal(
    JSON.parse(backupResult.stdout).report.counts.memeLaunches,
    1,
  );

  const rejectedRestore = spawnSync(
    process.execPath,
    [restoreScript, "--backup", backupFilename, "--file", filename],
    { encoding: "utf8" },
  );
  assert.equal(rejectedRestore.status, 1);
  assert.match(rejectedRestore.stderr, /--confirm-stopped/);

  const restoreResult = spawnSync(
    process.execPath,
    [
      restoreScript,
      "--backup", backupFilename,
      "--file", filename,
      "--confirm-stopped",
      "--json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(restoreResult.status, 0, restoreResult.stderr);
  const restored = JSON.parse(restoreResult.stdout);
  assert.equal(restored.report.counts.memeLaunches, 1);
  assert.ok(existsSync(restored.rollback));
});

test("rejects a corrupt backup without replacing the target", (context) => {
  const filename = temporaryDatabase(context);
  const corruptBackup = path.join(path.dirname(filename), "corrupt.sqlite");
  const store = new ClobSqliteStore({
    filename,
    processorName: "clob:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  store.save({
    ledgerVersion: "20",
    nextVersion: "21",
    lastContractVersion: "20",
    hasSynced: true,
    ordersByMarket: [["0", []]],
    tradesByMarket: [["0", []]],
  });
  store.close();
  writeFileSync(corruptBackup, "not a SQLite database");

  assert.throws(
    () => restoreProjectionDatabase({
      backupFilename: corruptBackup,
      targetFilename: filename,
      confirmedStopped: true,
    }),
  );
  const report = inspectProjectionDatabase(filename);
  assert.equal(report.integrity, "ok");
  assert.equal(report.processors.clob[0].ledgerVersion, "20");
});

test("backs up and compacts a stopped projection database", async (context) => {
  const filename = temporaryDatabase(context);
  const backupFilename = path.join(
    path.dirname(filename),
    "before-compaction.sqlite",
  );
  const store = new ClobSqliteStore({
    filename,
    processorName: "clob:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  const largeOrders = Array.from({ length: 500 }, (_, index) => [
    String(index),
    {
      orderId: String(index),
      version: "20",
      price: "190",
      size: "100",
      padding: "x".repeat(200),
    },
  ]);
  store.save({
    ledgerVersion: "20",
    nextVersion: "21",
    lastContractVersion: "20",
    hasSynced: true,
    ordersByMarket: [["0", largeOrders]],
    tradesByMarket: [["0", []]],
  });
  store.save({
    ledgerVersion: "21",
    nextVersion: "22",
    lastContractVersion: "21",
    hasSynced: true,
    ordersByMarket: [["0", []]],
    tradesByMarket: [["0", []]],
  });
  store.close();

  await assert.rejects(
    compactProjectionDatabase({
      filename,
      backupFilename,
    }),
    /--confirm-stopped/,
  );
  const result = await compactProjectionDatabase({
    filename,
    backupFilename,
    confirmedStopped: true,
  });
  assert.equal(result.after.integrity, "ok");
  assert.equal(result.after.storage.freePages, 0);
  assert.ok(result.after.sizeBytes <= result.before.sizeBytes);
  assert.equal(result.after.processors.clob[0].ledgerVersion, "21");
  assert.equal(inspectProjectionDatabase(backupFilename).integrity, "ok");
});

test("exposes a guarded compaction CLI", (context) => {
  const filename = temporaryDatabase(context);
  const store = new MemeSqliteStore({
    filename,
    processorName: "meme-v2:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  store.save({
    ledgerVersion: "22",
    nextVersion: "23",
    lastContractVersion: "22",
    hasSynced: true,
    launches: [],
    tradesByLaunch: [],
    processedEvents: [],
  });
  store.close();

  const rejected = spawnSync(
    process.execPath,
    [compactScript, "--file", filename],
    { encoding: "utf8" },
  );
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /--confirm-stopped/);

  const backupFilename = path.join(path.dirname(filename), "compact-cli.sqlite");
  const result = spawnSync(
    process.execPath,
    [
      compactScript,
      "--file", filename,
      "--backup", backupFilename,
      "--confirm-stopped",
      "--json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.after.integrity, "ok");
  assert.equal(report.backup, backupFilename);
});

test("builds deterministic timestamped backup paths", () => {
  assert.equal(
    defaultProjectionBackupFile(
      "/srv/state/projections.sqlite",
      { now: new Date("2026-07-27T08:09:10.000Z") },
    ),
    "/srv/state/backups/projections-20260727T080910Z.sqlite",
  );
});

test("serves projection readiness through the real health endpoint", async (context) => {
  const filename = temporaryDatabase(context);
  const port = await availablePort();
  const child = spawn(process.execPath, [serverScript], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      PROJECTION_SQLITE_PATH: filename,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  context.after(() => {
    if (child.exitCode == null) child.kill("SIGTERM");
  });

  let health = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        health = await response.json();
        break;
      }
    } catch {
      // The child may still be binding its socket.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  assert.ok(health, stderr || "server did not become ready");
  assert.deepEqual(health, {
    status: "ok",
    projections: {
      enabled: true,
      clob: { state: "idle" },
      meme: { state: "idle" },
    },
  });
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("close", resolve));
});
