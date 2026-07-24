import assert from "node:assert/strict";
import test from "node:test";
import { projectOwnerOrders } from "../src/owner-orders.js";

const moduleAddress = "0xcafe";
const owner = "0xa11ce";

function transaction(version, events) {
  return {
    type: "user_transaction",
    success: true,
    version: String(version),
    hash: `0x${version}`,
    timestamp: String(version * 1_000_000),
    events,
  };
}

function placed(version, orderId, clientOrderId) {
  return transaction(version, [{
    type: `${moduleAddress}::swap_events::OrderPlaced`,
    data: {
      market_id: "2",
      order_id: orderId,
      owner,
      is_bid: true,
      price: "10000",
      original_size: "1000000",
      remaining_size: "1000000",
      client_order_id: { vec: [clientOrderId] },
      cancelled: false,
    },
  }]);
}

test("rebuilds an owner's open orders from recent account transactions", () => {
  assert.deepEqual(projectOwnerOrders([placed(10, "7", "maker-7")], moduleAddress, "2", owner), [{
    orderId: "7",
    marketId: "2",
    owner,
    isBid: true,
    price: "10000",
    originalSize: "1000000",
    size: "1000000",
    clientOrderId: "maker-7",
    version: "10",
    hash: "0x10",
    timestamp: "10000000",
  }]);
});

test("removes orders cancelled by client order ID", () => {
  const cancelled = transaction(11, [{
    type: `${moduleAddress}::swap_events::OrderCancelledByClientId`,
    data: { market_id: "2", client_order_id: "maker-7", owner },
  }]);
  assert.deepEqual(projectOwnerOrders([cancelled, placed(10, "7", "maker-7")], moduleAddress, "2", owner), []);
});

test("removes an order closed by the shared market engine event", () => {
  const cancelled = transaction(11, [{
    type: "0x7::market_types::OrderEvent",
    data: {
      order_id: "7",
      user: owner,
      remaining_size: "0",
      status: { __variant__: "CANCELLED" },
    },
  }]);
  assert.deepEqual(projectOwnerOrders([cancelled, placed(10, "7", "maker-7")], moduleAddress, "2", owner), []);
});

test("keeps markets and owners isolated", () => {
  assert.deepEqual(projectOwnerOrders([placed(10, "7", "maker-7")], moduleAddress, "1", owner), []);
  assert.deepEqual(projectOwnerOrders([placed(10, "7", "maker-7")], moduleAddress, "2", "0xb0b"), []);
});
