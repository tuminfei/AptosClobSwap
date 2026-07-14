import assert from "node:assert/strict";
import test from "node:test";
import {
  extractPlacedOrders,
  mergeOpenOrders,
  openOrdersEqual,
  sameAccount,
} from "../../frontend/order-utils.mjs";

const moduleAddress = "0xcafe";

test("extracts an open maker order from a committed wallet transaction", () => {
  const orders = extractPlacedOrders({
    version: "42",
    hash: "0x42",
    timestamp: "42000000",
    events: [{
      type: "0x000000000000cafe::swap_events::OrderPlaced",
      data: {
        market_id: "2",
        order_id: "77",
        owner: "0x000a11ce",
        is_bid: true,
        price: "10000",
        original_size: "100000000",
        remaining_size: "100000000",
        client_order_id: { vec: ["maker-quote-77"] },
        cancelled: false,
      },
    }],
  }, moduleAddress);

  assert.equal(orders.length, 1);
  assert.equal(orders[0].orderId, "77");
  assert.equal(orders[0].clientOrderId, "maker-quote-77");
  assert.equal(orders[0].locallyConfirmed, true);
});

test("ignores orders cancelled during placement", () => {
  const orders = extractPlacedOrders({
    events: [{
      type: `${moduleAddress}::swap_events::OrderPlaced`,
      data: { order_id: "8", market_id: "0", remaining_size: "0", cancelled: true },
    }],
  }, moduleAddress);
  assert.deepEqual(orders, []);
});

test("merges local orders immediately and lets indexed data become canonical", () => {
  const local = { orderId: "7", version: "10", size: "100", locallyConfirmed: true };
  const indexed = { orderId: "7", version: "12", size: "60" };
  const another = { orderId: "8", version: "11", size: "20", locallyConfirmed: true };
  assert.deepEqual(mergeOpenOrders([indexed], [local, another]), [
    { ...indexed, locallyConfirmed: false },
    another,
  ]);
});

test("compares short and padded Aptos account addresses", () => {
  assert.equal(sameAccount("0x000a11ce", "0xa11ce"), true);
});

test("detects whether rendered open-order data actually changed", () => {
  const order = {
    orderId: "7",
    marketId: "2",
    owner: "0xA11CE",
    isBid: true,
    price: "100",
    size: "20",
    clientOrderId: "maker-7",
  };
  assert.equal(openOrdersEqual([order], [{ ...order, owner: "0xa11ce" }]), true);
  assert.equal(openOrdersEqual([order], [{ ...order, size: "19" }]), false);
  assert.equal(openOrdersEqual([order], []), false);
});
