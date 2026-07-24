import assert from "node:assert/strict";
import test from "node:test";
import { ChainProjection } from "../src/chain-projection.js";

const moduleAddress = "0xcafe";
const marketAddress = "0xbeef";

function orderEvent(version, orderId, { isBid, price, remaining, sizeDelta = 0, isTaker = false, parent = moduleAddress, status = "OPEN" }) {
  return {
    type: "user_transaction",
    version: String(version),
    hash: `0x${version}`,
    timestamp: String(version * 1_000_000),
    success: true,
    events: [{
      type: "0x7::market_types::OrderEvent",
      data: {
        parent,
        market: marketAddress,
        order_id: orderId,
        user: "0xa11ce",
        is_bid: isBid,
        is_taker: isTaker,
        price: String(price),
        remaining_size: String(remaining),
        size_delta: String(sizeDelta),
        status: { __variant__: status },
      },
    }],
  };
}

function placedOrderEvent(version, orderId, { clientOrderId, isBid, price, remaining, owner = "0xa11ce" }) {
  const transaction = orderEvent(version, orderId, { isBid, price, remaining });
  transaction.events.push({
    type: `${moduleAddress}::swap_events::OrderPlaced`,
    data: {
      market_id: "0",
      order_id: orderId,
      owner,
      is_bid: isBid,
      price: String(price),
      original_size: String(remaining),
      remaining_size: String(remaining),
      client_order_id: { vec: clientOrderId ? [clientOrderId] : [] },
      cancelled: false,
    },
  });
  return transaction;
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

  const trade = projection.currentSnapshot().trades["0"][0];
  assert.equal(trade.side, "buy");
  assert.equal(trade.price, "210");
  assert.equal(trade.baseAmount, "10");
});

test("projects crossing limit-order fills from maker OrderEvent data", () => {
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    market: { id: "0", engineAddress: marketAddress, priceScale: "100", lotSize: "10", feeBps: "30" },
  });
  projection.applyTransactions([
    placedOrderEvent(1, "7", {
      clientOrderId: "maker-ask-7",
      isBid: false,
      price: 210,
      remaining: 100,
    }),
    orderEvent(2, "7", {
      isBid: false,
      price: 210,
      remaining: 60,
      sizeDelta: 40,
      parent: "0xb0b",
      status: "FILLED",
    }),
  ]);

  const snapshot = projection.currentSnapshot();
  assert.deepEqual(snapshot.market.asks, [{ price: "210", size: "60" }]);
  assert.deepEqual(snapshot.trades["0"], [{
    version: "2",
    hash: "0x2",
    timestamp: "2000000",
    orderId: "7",
    marketId: "0",
    user: "0xb0b",
    side: "buy",
    exactOut: false,
    price: "210",
    baseAmount: "40",
    quoteAmount: "84",
    feeAmount: "0",
    fillCount: "1",
  }]);
});

test("projects open user orders with client IDs and live remaining size", () => {
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    market: { id: "0", engineAddress: marketAddress, priceScale: "100", lotSize: "10", feeBps: "30" },
  });
  projection.applyTransactions([
    placedOrderEvent(1, "7", {
      clientOrderId: "maker-quote-7",
      isBid: false,
      price: 210,
      remaining: 100,
    }),
    orderEvent(2, "7", { isBid: false, price: 210, remaining: 60 }),
  ]);

  assert.deepEqual(projection.currentSnapshot().orders["0"], [{
    orderId: "7",
    owner: "0xa11ce",
    isBid: false,
    price: "210",
    originalSize: "100",
    size: "60",
    clientOrderId: "maker-quote-7",
    version: "2",
    hash: "0x1",
    timestamp: "1000000",
  }]);
});

test("keeps order books isolated across dynamic markets", () => {
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    markets: [
      { id: "0", engineAddress: marketAddress, priceScale: "100", lotSize: "10", feeBps: "30" },
      { id: "1", engineAddress: "0xfeed", priceScale: "1000", lotSize: "1", feeBps: "30" },
    ],
  });
  const second = orderEvent(2, "2", { isBid: false, price: 500, remaining: 25 });
  second.events[0].data.market = "0xfeed";
  second.events[0].data.parent = "0xa11ce";
  projection.applyTransactions([
    orderEvent(1, "1", { isBid: true, price: 190, remaining: 100 }),
    second,
  ]);

  const snapshot = projection.currentSnapshot();
  assert.equal(snapshot.markets["0"].bids.length, 1);
  assert.equal(snapshot.markets["0"].asks.length, 0);
  assert.equal(snapshot.markets["1"].bids.length, 0);
  assert.equal(snapshot.markets["1"].asks.length, 1);
});

test("does not scan transactions when no markets exist", async () => {
  const requests = [];
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    markets: [],
    ledgerVersion: "10",
  }, async (url) => {
    requests.push(url);
    return new Response(JSON.stringify({ ledger_version: "50000" }), { status: 200 });
  });

  await projection.sync();
  assert.deepEqual(requests, ["http://localhost:8080/v1"]);
  assert.equal(projection.ledgerVersion, "50000");
});

test("bounds initial transaction history and sends the configured API key", async () => {
  const requests = [];
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    markets: [{ id: "0", engineAddress: marketAddress }],
    ledgerVersion: "1",
    historyLimit: "100",
    apiKey: "test-key",
  }, async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/v1")) {
      return new Response(JSON.stringify({ ledger_version: "50000" }), { status: 200 });
    }
    return new Response("[]", { status: 200 });
  });

  await projection.sync();
  assert.equal(requests[1].url, "http://localhost:8080/v1/transactions?start=49901&limit=100");
  assert.equal(requests[0].options.headers.authorization, "Bearer test-key");
});

test("uses the Indexer contract transaction stream instead of scanning all Devnet transactions", async () => {
  const requests = [];
  const transactions = new Map([
    ["150", placedOrderEvent(150, "7", {
      clientOrderId: "indexed-bid",
      isBid: true,
      price: 190,
      remaining: 100,
    })],
    ["200", placedOrderEvent(200, "8", {
      clientOrderId: "indexed-ask",
      isBid: false,
      price: 210,
      remaining: 50,
    })],
  ]);
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "https://api.devnet.aptoslabs.com/v1",
    network: "devnet",
    markets: [{ id: "0", engineAddress: marketAddress }],
    ledgerVersion: "100",
    apiKey: "test-key",
  }, async (url, options = {}) => {
    requests.push({ url, options });
    if (url.endsWith("/v1")) {
      return new Response(JSON.stringify({ ledger_version: "500" }), { status: 200 });
    }
    if (url.endsWith("/graphql")) {
      const request = JSON.parse(options.body);
      assert.equal(request.variables.address, moduleAddress);
      assert.equal(request.variables.after, "100");
      return new Response(JSON.stringify({
        data: { user_transactions: [{ version: 150 }, { version: 200 }] },
      }), { status: 200 });
    }
    const version = url.split("/").at(-1);
    return new Response(JSON.stringify(transactions.get(version)), { status: 200 });
  });

  await projection.sync();
  const snapshot = projection.currentSnapshot();
  assert.deepEqual(snapshot.market.bids, [{ price: "190", size: "100" }]);
  assert.deepEqual(snapshot.market.asks, [{ price: "210", size: "50" }]);
  assert.equal(requests.some(({ url }) => url.includes("/transactions?start=")), false);
  assert.equal(requests.find(({ url }) => url.endsWith("/graphql")).options.headers.authorization, "Bearer test-key");
});

test("does not skip unprocessed transactions after the initial sync", async () => {
  const transactionRequests = [];
  let ledgerRequest = 0;
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    markets: [{ id: "0", engineAddress: marketAddress }],
    ledgerVersion: "100",
    historyLimit: "100",
  }, async (url) => {
    if (url.endsWith("/v1")) {
      ledgerRequest += 1;
      return new Response(JSON.stringify({ ledger_version: ledgerRequest === 1 ? "200" : "5000" }), { status: 200 });
    }
    transactionRequests.push(url);
    if (transactionRequests.length === 1) {
      return new Response(JSON.stringify(Array.from({ length: 100 }, (_, index) => ({
        type: "block_metadata_transaction",
        version: String(index + 101),
      }))), { status: 200 });
    }
    return new Response("[]", { status: 200 });
  });

  await projection.sync();
  await projection.sync();
  assert.equal(transactionRequests[1], "http://localhost:8080/v1/transactions?start=201&limit=100");
});

test("returns the current snapshot while a slow chain sync continues", async () => {
  const projection = new ChainProjection({
    moduleAddress,
    restUrl: "http://localhost:8080/v1",
    markets: [{ id: "0", engineAddress: marketAddress }],
  }, async () => new Promise((resolve) => {
    setTimeout(() => resolve(new Response(JSON.stringify({ ledger_version: "500" }), { status: 200 })), 50);
  }));

  const startedAt = Date.now();
  const snapshot = await projection.snapshot(5);
  assert.ok(Date.now() - startedAt < 40);
  assert.deepEqual(snapshot.orders["0"], []);
});
