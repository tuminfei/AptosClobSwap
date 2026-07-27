import assert from "node:assert/strict";
import test from "node:test";
import { MemeProjection } from "../src/meme-projection.js";

const MODULE = "0xabc";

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

function created(version = 10) {
  return transaction(version, [event("MemeCreated", {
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

test("projects Meme events once when a transaction is consumed repeatedly", () => {
  const projection = new MemeProjection({ moduleAddress: MODULE, restUrl: "http://localhost", ledgerVersion: "1" });
  const trade = transaction(11, [event("CurveTrade", {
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

  projection.applyTransactions([created(), trade, trade]);
  projection.applyTransactions([trade]);

  const snapshot = projection.currentSnapshot();
  assert.equal(snapshot.trades["0"].length, 1);
  assert.equal(snapshot.launches[0].realAptReserve, "9900");
  assert.equal(snapshot.launches[0].symbol, "MEME");
});

test("does not let a late older lifecycle event roll state backwards", () => {
  const projection = new MemeProjection({ moduleAddress: MODULE, restUrl: "http://localhost" });
  projection.applyTransactions([
    transaction(30, [event("MemeGraduated", {
      metadata: "0x102",
      market_id: "7",
      anchor_price: "123",
      apt_liquidity: "500000",
      token_liquidity: "400000",
      bid_order_count: "4",
      ask_order_count: "4",
    })]),
  ]);
  projection.applyTransactions([
    transaction(20, [event("LaunchStatusChanged", {
      former_status: "0",
      new_status: "1",
      actor: "0xb0b",
    })]),
  ]);

  const launch = projection.currentSnapshot().launches[0];
  assert.equal(launch.statusCode, "4");
  assert.equal(launch.marketId, "7");
  assert.equal(launch.lastUpdateVersion, "30");
});

test("rebuild produces the same projection after resetting its checkpoint", () => {
  const projection = new MemeProjection({ moduleAddress: MODULE, restUrl: "http://localhost", ledgerVersion: "5" });
  const transactions = [
    created(),
    transaction(12, [
      event("LaunchStatusChanged", { former_status: "0", new_status: "1", actor: "0xb0b" }),
    ]),
  ];
  projection.applyTransactions(transactions);
  const before = projection.currentSnapshot();

  projection.reset();
  projection.applyTransactions([...transactions].reverse());

  assert.deepEqual(projection.currentSnapshot(), before);
});
