import assert from "node:assert/strict";
import test from "node:test";
import { BotChain } from "../bot/chain.js";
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

test("builds framework and package Move view payloads through one chain API", async () => {
  const chain = Object.create(BotChain.prototype);
  chain.config = { moduleAddress: "0xcafe" };
  const payloads = [];
  chain.aptos = {
    viewJson: async ({ payload }) => {
      payloads.push(payload);
      return ["7"];
    },
  };

  await chain.view("meme_registry", "launch_count");
  await chain.viewAt(
    "0x1::primary_fungible_store::balance",
    ["0x2", "0x3"],
    ["0x1::fungible_asset::Metadata"],
  );

  assert.deepEqual(payloads, [
    {
      function: "0xcafe::meme_registry::launch_count",
      typeArguments: [],
      functionArguments: [],
    },
    {
      function: "0x1::primary_fungible_store::balance",
      typeArguments: ["0x1::fungible_asset::Metadata"],
      functionArguments: ["0x2", "0x3"],
    },
  ]);
});

test("builds live transactions with the configured batch gas ceiling", async () => {
  const chain = Object.create(BotChain.prototype);
  let buildInput;
  chain.config = {
    mode: "live",
    network: "local",
    moduleAddress: "0xcafe",
    maxGasAmount: 200_000,
    simulationTimeoutMs: 2_000,
  };
  chain.log = () => {};
  chain.aptos = {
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

  await chain.submitNow(
    { accountAddress: "0x1", publicKey: "public-key" },
    "swap_router",
    "place_limit_orders_batch",
    ["0"],
  );

  assert.deepEqual(buildInput.options, { maxGasAmount: 200_000 });
});

test("submits on a Localnet-only simulation timeout", async () => {
  const chain = Object.create(BotChain.prototype);
  const events = [];
  chain.config = {
    mode: "live",
    network: "local",
    moduleAddress: "0xcafe",
    maxGasAmount: 200_000,
    simulationTimeoutMs: 1,
  };
  chain.log = (event) => events.push(event);
  chain.aptos = {
    transaction: {
      build: { simple: async () => ({ raw: "transaction" }) },
      simulate: { simple: async () => new Promise(() => {}) },
    },
    signAndSubmitTransaction: async () => ({ hash: "0x1" }),
    waitForTransaction: async () => ({ success: true, hash: "0x1" }),
  };

  await chain.submitNow(
    { accountAddress: "0x1", publicKey: "public-key" },
    "swap_router",
    "place_limit_orders_batch",
    ["0"],
  );

  assert.deepEqual(events, ["local_simulation_timeout", "transaction_committed"]);
});

test("rejects a simulation timeout outside Localnet", async () => {
  const chain = Object.create(BotChain.prototype);
  chain.config = {
    mode: "live",
    network: "devnet",
    moduleAddress: "0xcafe",
    maxGasAmount: 200_000,
    simulationTimeoutMs: 1,
  };
  chain.log = () => {};
  chain.aptos = {
    transaction: {
      build: { simple: async () => ({ raw: "transaction" }) },
      simulate: { simple: async () => new Promise(() => {}) },
    },
  };

  await assert.rejects(
    chain.submitNow(
      { accountAddress: "0x1", publicKey: "public-key" },
      "swap_router",
      "place_limit_orders_batch",
      ["0"],
    ),
    /Simulation timed out/,
  );
});

test("serializes submissions that share one Aptos account", async () => {
  const chain = Object.create(BotChain.prototype);
  chain.config = { mode: "live" };
  chain.accountQueues = new Map();
  let active = 0;
  let maximumActive = 0;
  const order = [];
  chain.submitNow = async (_account, _module, functionName) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    order.push(`start:${functionName}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push(`end:${functionName}`);
    active -= 1;
    return functionName;
  };
  const account = { accountAddress: { toString: () => "0x1" } };

  const results = await Promise.all([
    chain.submit(account, "swap_router", "first", []),
    chain.submit(account, "meme_launchpad", "second", []),
  ]);

  assert.deepEqual(results, ["first", "second"]);
  assert.equal(maximumActive, 1);
  assert.deepEqual(order, ["start:first", "end:first", "start:second", "end:second"]);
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
