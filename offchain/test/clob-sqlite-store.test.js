import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ChainProjection } from "../src/chain-projection.js";
import { ClobSqliteStore } from "../src/clob-sqlite-store.js";
import { MemeSqliteStore } from "../src/meme-sqlite-store.js";

const MODULE = "0xcafe";
const MARKET = "0xbeef";

function temporaryDatabase(context) {
  const directory = mkdtempSync(path.join(tmpdir(), "clob-sqlite-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "projections.sqlite");
}

function openStore(filename, overrides = {}) {
  return new ClobSqliteStore({
    filename,
    processorName: "clob:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
    ...overrides,
  });
}

function orderTransaction(version, orderId, remaining = "100") {
  return {
    type: "user_transaction",
    success: true,
    version: String(version),
    hash: `0x${version}`,
    timestamp: `${version}000000`,
    events: [
      {
        type: "0x7::market_types::OrderEvent",
        data: {
          parent: "0xa11ce",
          market: MARKET,
          order_id: orderId,
          user: "0xa11ce",
          is_bid: true,
          is_taker: false,
          price: "190",
          remaining_size: remaining,
          size_delta: "0",
          status: { __variant__: remaining === "0" ? "FILLED" : "OPEN" },
        },
      },
      {
        type: `${MODULE}::swap_events::OrderPlaced`,
        data: {
          market_id: "0",
          order_id: orderId,
          owner: "0xa11ce",
          is_bid: true,
          price: "190",
          original_size: "100",
          remaining_size: remaining,
          client_order_id: { vec: ["maker-1"] },
          cancelled: false,
        },
      },
    ],
  };
}

function swapTransaction(version) {
  return {
    type: "user_transaction",
    success: true,
    version: String(version),
    hash: `0x${version}`,
    timestamp: `${version}000000`,
    events: [{
      type: `${MODULE}::swap_events::SwapExecuted`,
      data: {
        market_id: "0",
        order_id: "9",
        user: "0xb0b",
        is_buy: true,
        is_exact_out: false,
        amount_in_used: "21",
        amount_out: "10",
        fee_amount: "0",
        fill_count: "1",
      },
    }],
  };
}

function persistedSnapshot() {
  return {
    ledgerVersion: "18446744073709551616",
    nextVersion: "18446744073709551617",
    lastContractVersion: "18446744073709551616",
    hasSynced: true,
    ordersByMarket: [
      ["0", [
        ["18446744073709551616", {
          orderId: "18446744073709551616",
          version: "18446744073709551616",
          price: "190",
          size: "100",
        }],
      ]],
      ["18446744073709551616", []],
    ],
    tradesByMarket: [
      ["0", [{
        marketId: "0",
        version: "18446744073709551616",
        price: "190",
        baseAmount: "10",
      }]],
      ["18446744073709551616", []],
    ],
  };
}

test("persists CLOB orders, trades, checkpoints, and unsigned u64 values", (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  const snapshot = persistedSnapshot();

  store.save(snapshot);

  assert.deepEqual(store.load(), snapshot);
  assert.deepEqual(store.status().counts, {
    markets: 2,
    orders: 1,
    trades: 1,
  });
  assert.equal(store.status().journalMode, "wal");
});

test("rolls back the complete CLOB projection when a row is invalid", (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  const snapshot = persistedSnapshot();
  store.save(snapshot);
  const invalid = structuredClone(snapshot);
  invalid.ordersByMarket[0][1][0][0] = "not-an-order";

  assert.throws(() => store.save(invalid), /orderId must be a decimal integer/);
  assert.deepEqual(store.load(), snapshot);
});

test("shares one SQLite file with the isolated Meme projection tables", (context) => {
  const filename = temporaryDatabase(context);
  const clobStore = openStore(filename);
  const snapshot = persistedSnapshot();
  clobStore.save(snapshot);
  const memeStore = new MemeSqliteStore({
    filename,
    processorName: "meme-v2:local:4:0xcafe",
    moduleAddress: MODULE,
    deploymentVersion: "5",
  });
  context.after(() => {
    memeStore.close();
    clobStore.close();
  });

  memeStore.save({
    ledgerVersion: "20",
    nextVersion: "21",
    lastContractVersion: "20",
    hasSynced: true,
    launches: [],
    tradesByLaunch: [],
    processedEvents: [],
  });

  assert.deepEqual(clobStore.load(), snapshot);
  assert.equal(memeStore.load().ledgerVersion, "20");
});

test("resumes CLOB ledger projection without replaying persisted history", async (context) => {
  const filename = temporaryDatabase(context);
  const deployment = {
    moduleAddress: MODULE,
    restUrl: "http://localhost",
    network: "local",
    ledgerVersion: "5",
    markets: [{
      id: "0",
      engineAddress: MARKET,
      priceScale: "100",
      lotSize: "10",
      feeBps: "30",
    }],
  };
  const firstRequests = [];
  const firstStore = openStore(filename);
  const first = new ChainProjection(deployment, async (url) => {
    firstRequests.push(url);
    if (url === deployment.restUrl) {
      return new Response(JSON.stringify({ ledger_version: "11" }));
    }
    assert.match(url, /transactions\?start=6&limit=6$/);
    return new Response(JSON.stringify([
      orderTransaction(10, "1"),
      swapTransaction(11),
    ]));
  }, firstStore);

  await first.sync();
  assert.equal(first.currentSnapshot().orders["0"].length, 1);
  assert.equal(first.currentSnapshot().trades["0"].length, 1);
  assert.equal(firstRequests.length, 2);
  firstStore.close();

  const secondRequests = [];
  const secondStore = openStore(filename);
  context.after(() => secondStore.close());
  const second = new ChainProjection(deployment, async (url) => {
    secondRequests.push(url);
    if (url === deployment.restUrl) {
      return new Response(JSON.stringify({ ledger_version: "12" }));
    }
    assert.match(url, /transactions\?start=12&limit=1$/);
    return new Response(JSON.stringify([orderTransaction(12, "1", "60")]));
  }, secondStore);

  await second.sync();

  const snapshot = second.currentSnapshot();
  assert.equal(snapshot.orders["0"][0].size, "60");
  assert.equal(snapshot.trades["0"].length, 1);
  assert.deepEqual(secondRequests, [
    "http://localhost",
    "http://localhost/transactions?start=12&limit=1",
  ]);
});

test("rejects a CLOB checkpoint from an older network incarnation", async (context) => {
  const store = openStore(temporaryDatabase(context));
  context.after(() => store.close());
  store.save({
    ledgerVersion: "100",
    nextVersion: "101",
    lastContractVersion: "100",
    hasSynced: true,
    ordersByMarket: [],
    tradesByMarket: [],
  });
  const projection = new ChainProjection({
    moduleAddress: MODULE,
    restUrl: "http://localhost",
    network: "local",
    ledgerVersion: "5",
    markets: [{ id: "0", engineAddress: MARKET }],
  }, async () => new Response(JSON.stringify({ ledger_version: "99" })), store);

  await assert.rejects(
    projection.sync(),
    /ledger is older than the persisted CLOB checkpoint/,
  );
});
