import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { MemeProjection } from "../src/meme-projection.js";
import { MemeSqliteStore } from "../src/meme-sqlite-store.js";

const MODULE = "0xabc";

function temporaryDatabase(context) {
  const directory = mkdtempSync(path.join(tmpdir(), "meme-sqlite-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "projection.sqlite");
}

function openStore(filename, overrides = {}) {
  return new MemeSqliteStore({
    filename,
    processorName: "meme-v2:local:4:0xabc",
    moduleAddress: MODULE,
    deploymentVersion: "5",
    ...overrides,
  });
}

function transaction(version, events) {
  return {
    type: "user_transaction",
    success: true,
    version: String(version),
    hash: `0x${version}`,
    timestamp: `${version}000000`,
    events,
  };
}

function event(name, data) {
  return {
    type: `${MODULE}::meme_events::${name}`,
    data: { launch_id: "0", ...data },
  };
}

function created() {
  return transaction(10, [event("MemeCreated", {
    launch_address: "0x101",
    metadata: "0x102",
    creator: "0x103",
    name: "Meme",
    symbol: "MEME",
    fixed_supply: "1000000",
    virtual_apt_reserve: "50000",
    graduation_apt_threshold: "500000",
  })]);
}

function trade() {
  return transaction(11, [event("CurveTrade", {
    metadata: "0x102",
    trader: "0xb0b",
    is_buy: true,
    amount_in: "10000",
    amount_out: "165275",
    fee_amount: "100",
    token_reserve_after: "834725",
    real_apt_reserve_after: "9900",
    virtual_apt_reserve: "50000",
  })]);
}

function persistedSnapshot() {
  return {
    ledgerVersion: "18446744073709551616",
    nextVersion: "18446744073709551617",
    lastContractVersion: "18446744073709551616",
    hasSynced: true,
    launches: [
      ["2", { launchId: "2", symbol: "TWO" }],
      ["18446744073709551616", {
        launchId: "18446744073709551616",
        symbol: "BIG",
      }],
    ],
    tradesByLaunch: [
      ["2", [{
        launchId: "2",
        version: "18446744073709551616",
        eventIndex: 1,
        amountIn: "100",
      }]],
      ["18446744073709551616", []],
    ],
    processedEvents: [
      "2:0",
      "18446744073709551616:1",
    ],
  };
}

test("persists a projection and preserves unsigned 64-bit decimal values", (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  const snapshot = persistedSnapshot();

  store.save(snapshot);

  assert.deepEqual(store.load(), snapshot);
  assert.deepEqual(store.status().counts, {
    launches: 2,
    trades: 1,
    events: 2,
  });
  assert.equal(store.status().journalMode, "wal");
});

test("rolls back the complete projection when a row is invalid", (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  const snapshot = persistedSnapshot();
  store.save(snapshot);
  const invalid = structuredClone(snapshot);
  invalid.tradesByLaunch[0][1][0].eventIndex = -1;

  assert.throws(
    () => store.save(invalid),
    /trade\.eventIndex must be a non-negative safe integer/,
  );
  assert.deepEqual(store.load(), snapshot);
});

test("isolates processors and rejects deployment identity mismatches", (context) => {
  const filename = temporaryDatabase(context);
  const store = openStore(filename);
  store.save(persistedSnapshot());
  store.close();

  const otherProcessor = openStore(filename, { processorName: "meme-v2:devnet:154:0xabc" });
  assert.equal(otherProcessor.load(), null);
  otherProcessor.close();

  const wrongModule = openStore(filename, { moduleAddress: "0xdef" });
  assert.throws(() => wrongModule.load(), /module mismatch/);
  wrongModule.close();

  const wrongDeployment = openStore(filename, { deploymentVersion: "6" });
  assert.throws(() => wrongDeployment.load(), /deployment mismatch/);
  wrongDeployment.close();
});

test("resumes ledger projection from the durable checkpoint after restart", async (context) => {
  const filename = temporaryDatabase(context);
  const deployment = {
    moduleAddress: MODULE,
    restUrl: "http://localhost",
    network: "local",
    ledgerVersion: "5",
  };
  const firstRequests = [];
  const firstFetcher = async (url) => {
    firstRequests.push(url);
    if (url === deployment.restUrl) {
      return new Response(JSON.stringify({ ledger_version: "11" }));
    }
    assert.match(url, /transactions\?start=6&limit=6$/);
    return new Response(JSON.stringify([created(), trade()]));
  };
  const firstStore = openStore(filename);
  const first = new MemeProjection(deployment, firstFetcher, firstStore);

  await first.sync();
  assert.equal(first.currentSnapshot().trades["0"].length, 1);
  assert.equal(firstRequests.length, 2);
  assert.equal(firstStore.status().counts.events, 0);
  firstStore.close();

  const secondRequests = [];
  const secondFetcher = async (url) => {
    secondRequests.push(url);
    if (url === deployment.restUrl) {
      return new Response(JSON.stringify({ ledger_version: "12" }));
    }
    assert.match(url, /transactions\?start=12&limit=1$/);
    return new Response(JSON.stringify([
      transaction(12, [event("LaunchStatusChanged", {
        former_status: "0",
        new_status: "1",
        actor: "0xb0b",
      })]),
    ]));
  };
  const secondStore = openStore(filename);
  context.after(() => secondStore.close());
  const second = new MemeProjection(deployment, secondFetcher, secondStore);

  await second.sync();

  const snapshot = second.currentSnapshot();
  assert.equal(snapshot.launches[0].statusCode, "1");
  assert.equal(snapshot.trades["0"].length, 1);
  assert.deepEqual(secondRequests, [
    "http://localhost",
    "http://localhost/transactions?start=12&limit=1",
  ]);
  assert.equal(secondStore.status().counts.events, 0);
});

test("prunes legacy event keys covered by the committed checkpoint", async (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  store.save({
    ledgerVersion: "11",
    nextVersion: "12",
    lastContractVersion: "11",
    hasSynced: true,
    launches: [],
    tradesByLaunch: [],
    processedEvents: ["10:0", "11:1"],
  });
  const projection = new MemeProjection({
    moduleAddress: MODULE,
    restUrl: "http://localhost",
    network: "local",
    ledgerVersion: "5",
  }, async (url) => {
    assert.equal(url, "http://localhost");
    return new Response(JSON.stringify({ ledger_version: "11" }));
  }, store);

  await projection.sync();

  assert.equal(store.status().counts.events, 0);
  assert.deepEqual(store.load().processedEvents, []);
});

test("rejects a persisted checkpoint from an older network incarnation", async (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  store.save({
    ledgerVersion: "100",
    nextVersion: "101",
    lastContractVersion: "100",
    hasSynced: true,
    launches: [],
    tradesByLaunch: [],
    processedEvents: [],
  });
  const projection = new MemeProjection({
    moduleAddress: MODULE,
    restUrl: "http://localhost",
    network: "local",
    ledgerVersion: "5",
  }, async () => new Response(JSON.stringify({ ledger_version: "99" })), store);

  await assert.rejects(
    projection.sync(),
    /ledger is older than the persisted Meme checkpoint/,
  );
});
