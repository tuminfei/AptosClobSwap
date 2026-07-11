import assert from "node:assert/strict";
import test from "node:test";
import { ChainProjection } from "../src/chain-projection.js";

const moduleAddress = "0xcafe";
const marketAddress = "0xbeef";

function orderEvent(version, orderId, { isBid, price, remaining, status = "OPEN" }) {
  return {
    type: "user_transaction",
    version: String(version),
    hash: `0x${version}`,
    timestamp: String(version * 1_000_000),
    success: true,
    events: [{
      type: "0x7::market_types::OrderEvent",
      data: {
        parent: moduleAddress,
        market: marketAddress,
        order_id: orderId,
        user: "0xa11ce",
        is_bid: isBid,
        is_taker: false,
        price: String(price),
        remaining_size: String(remaining),
        status: { __variant__: status },
      },
    }],
  };
}

test("projects current aggregated depth from order events", () => {
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    market: { id: "0", engineAddress: marketAddress, priceScale: "100", lotSize: "10", feeBps: "30" },
  });
  projection.applyTransactions([
    orderEvent(1, "1", { isBid: true, price: 190, remaining: 100 }),
    orderEvent(2, "2", { isBid: true, price: 190, remaining: 50 }),
    orderEvent(3, "3", { isBid: false, price: 210, remaining: 100 }),
    orderEvent(4, "1", { isBid: true, price: 190, remaining: 80, status: "FILLED" }),
    orderEvent(5, "2", { isBid: true, price: 190, remaining: 0, status: "CANCELLED" }),
  ]);

  const { market } = projection.currentSnapshot();
  assert.deepEqual(market.bids, [{ price: "190", size: "80" }]);
  assert.deepEqual(market.asks, [{ price: "210", size: "100" }]);
});

test("projects recent swaps with an average execution price", () => {
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    market: { id: "0", engineAddress: marketAddress, priceScale: "100", lotSize: "10", feeBps: "30" },
  });
  projection.applyTransactions([{
    type: "user_transaction",
    version: "9",
    hash: "0x9",
    timestamp: "9000000",
    success: true,
    events: [{
      type: `${moduleAddress}::swap_events::SwapExecuted`,
      data: {
        market_id: "0",
        order_id: "99",
        user: "0xb0b",
        is_buy: true,
        is_exact_out: false,
        amount_in_used: "21",
        amount_out: "10",
        fee_amount: "0",
        fill_count: "1",
      },
    }],
  }]);

  assert.equal(projection.trades[0].side, "buy");
  assert.equal(projection.trades[0].price, "210");
  assert.equal(projection.trades[0].baseAmount, "10");
});
