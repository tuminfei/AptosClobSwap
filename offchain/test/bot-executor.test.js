import assert from "node:assert/strict";
import test from "node:test";
import { booleanValue, BotExecutor, optionValue } from "../bot/executor.js";

test("decodes Move option values returned by router views", () => {
  assert.equal(optionValue({ vec: [] }), null);
  assert.equal(optionValue({ vec: ["190"] }), "190");
  assert.equal(optionValue(["200"]), "200");
});

test("decodes Move boolean view values", () => {
  assert.equal(booleanValue([true]), true);
  assert.equal(booleanValue(["true"]), true);
  assert.equal(booleanValue([false]), false);
  assert.equal(booleanValue(["false"]), false);
});

test("builds live transactions with the configured batch gas ceiling", async () => {
  const executor = Object.create(BotExecutor.prototype);
  let buildInput;
  executor.config = {
    mode: "live",
    network: "local",
    moduleAddress: "0xcafe",
    maxGasAmount: 200_000,
    simulationTimeoutMs: 2_000,
  };
  executor.log = () => {};
  executor.aptos = {
    transaction: {
      build: {
        simple: async (input) => {
          buildInput = input;
          return { raw: "transaction" };
        },
      },
      simulate: { simple: async () => [{ success: true }] },
    },
    signAndSubmitTransaction: async () => ({ hash: "0x1" }),
    waitForTransaction: async () => ({ success: true, hash: "0x1" }),
  };

  await executor.submit(
    { accountAddress: "0x1", publicKey: "public-key" },
    "place_limit_orders_batch",
    ["0"],
  );

  assert.deepEqual(buildInput.options, { maxGasAmount: 200_000 });
});

test("submits on a Localnet-only simulation timeout", async () => {
  const executor = Object.create(BotExecutor.prototype);
  const events = [];
  executor.config = {
    mode: "live",
    network: "local",
    moduleAddress: "0xcafe",
    maxGasAmount: 200_000,
    simulationTimeoutMs: 1,
  };
  executor.log = (event) => events.push(event);
  executor.aptos = {
    transaction: {
      build: { simple: async () => ({ raw: "transaction" }) },
      simulate: { simple: async () => new Promise(() => {}) },
    },
    signAndSubmitTransaction: async () => ({ hash: "0x1" }),
    waitForTransaction: async () => ({ success: true, hash: "0x1" }),
  };

  await executor.submit(
    { accountAddress: "0x1", publicKey: "public-key" },
    "place_limit_orders_batch",
    ["0"],
  );

  assert.deepEqual(events, ["local_simulation_timeout", "transaction_committed"]);
});

test("rejects a simulation timeout outside Localnet", async () => {
  const executor = Object.create(BotExecutor.prototype);
  executor.config = {
    mode: "live",
    network: "devnet",
    moduleAddress: "0xcafe",
    maxGasAmount: 200_000,
    simulationTimeoutMs: 1,
  };
  executor.log = () => {};
  executor.aptos = {
    transaction: {
      build: { simple: async () => ({ raw: "transaction" }) },
      simulate: { simple: async () => new Promise(() => {}) },
    },
  };

  await assert.rejects(
    executor.submit(
      { accountAddress: "0x1", publicKey: "public-key" },
      "place_limit_orders_batch",
      ["0"],
    ),
    /Simulation timed out/,
  );
});

test("builds one transaction payload for a batch of orders", async () => {
  const executor = Object.create(BotExecutor.prototype);
  executor.config = { marketId: 7n, maxMatchLimit: 20 };
  executor.maker = { account: "maker" };
  executor.submit = async (_account, functionName, args) => ({ functionName, args });
  const result = await executor.placeBatch([
    { price: "190", size: "50", isBid: true, clientOrderId: "bid-1" },
    { price: "210", size: "70", isBid: false, clientOrderId: "ask-1" },
  ]);

  assert.equal(result.functionName, "place_limit_orders_batch");
  assert.deepEqual(result.args, [
    "7",
    ["190", "210"],
    ["50", "70"],
    [true, false],
    ["bid-1", "ask-1"],
    20,
  ]);
});

test("builds one transaction payload for batch cancellation", async () => {
  const executor = Object.create(BotExecutor.prototype);
  executor.config = { marketId: 7n };
  executor.maker = { account: "maker" };
  executor.submit = async (_account, functionName, args) => ({ functionName, args });
  const result = await executor.cancelBatch(["bid-1", "ask-1"]);
  assert.equal(result.functionName, "cancel_orders_by_client_id_batch");
  assert.deepEqual(result.args, ["7", ["bid-1", "ask-1"]]);
});
