import assert from "node:assert/strict";
import test from "node:test";
import {
  Account,
  Aptos,
  AptosConfig,
  Ed25519PrivateKey,
  Network,
} from "@aptos-labs/ts-sdk";
import {
  createWebWalletSessionWithSdk,
  isRecoverableSimulationError,
  normalizeWebWalletRpcUrl,
  submitWebWalletEntry,
  verifyWebWalletSession,
  webWalletMaxGasAmount,
  webWalletNetworkAcceptsChainId,
  webWalletSimulationPayload,
} from "../../frontend/web-wallet-utils.mjs";

const TEST_PRIVATE_KEY = `0x${"11".repeat(32)}`;

test("creates an official SDK Web Wallet session without exposing its private key", () => {
  const session = createWebWalletSessionWithSdk({
    network: "devnet",
    rpcUrl: "https://api.devnet.aptoslabs.com/v1/",
    rpcApiKey: "test-key",
    privateKey: TEST_PRIVATE_KEY,
  }, {
    Account,
    Aptos,
    AptosConfig,
    Ed25519PrivateKey,
    Network,
  });

  assert.match(session.address, /^0x[0-9a-f]{64}$/);
  assert.equal(session.rpcUrl, "https://api.devnet.aptoslabs.com/v1");
  assert.equal(session.aptos.config.clientConfig.API_KEY, "test-key");
  assert.equal("privateKey" in session, false);
});

test("uses the custom SDK network so Localnet transactions read the live chain ID", () => {
  const session = createWebWalletSessionWithSdk({
    network: "local",
    rpcUrl: "http://127.0.0.1:8080/v1",
    privateKey: TEST_PRIVATE_KEY,
  }, {
    Account,
    Aptos,
    AptosConfig,
    Ed25519PrivateKey,
    Network,
  });

  assert.equal(session.aptos.config.network, Network.CUSTOM);
});

test("normalizes and validates Web Wallet RPC network settings", async () => {
  assert.equal(normalizeWebWalletRpcUrl("http://127.0.0.1:8080/v1/"), "http://127.0.0.1:8080/v1");
  assert.throws(() => normalizeWebWalletRpcUrl("ftp://example.com/v1"), /http or https/);
  assert.equal(webWalletNetworkAcceptsChainId("mainnet", 1), true);
  assert.equal(webWalletNetworkAcceptsChainId("testnet", 1), false);
  assert.equal(webWalletNetworkAcceptsChainId("devnet", 241), true);

  assert.deepEqual(
    await verifyWebWalletSession({
      address: "0xabc",
      aptos: { async getLedgerInfo() { return { chain_id: 241 }; } },
    }, "devnet"),
    { address: "0xabc", chainId: 241 },
  );
  await assert.rejects(
    verifyWebWalletSession({
      address: "0xabc",
      aptos: { async getLedgerInfo() { return { chain_id: 1 }; } },
    }, "devnet"),
    /does not match devnet/,
  );
});

test("uses a larger gas ceiling for market creation", () => {
  assert.equal(webWalletMaxGasAmount("0xcafe::token_factory::create_apt_market"), 1_000_000);
  assert.equal(webWalletMaxGasAmount("0xcafe::token_factory::create_token_and_apt_market"), 1_000_000);
  assert.equal(webWalletMaxGasAmount("0xcafe::token_factory::publish_token"), 200_000);
});

test("only treats simulation transport failures as recoverable", () => {
  assert.equal(isRecoverableSimulationError(new TypeError("Failed to fetch")), true);
  assert.equal(isRecoverableSimulationError({ status: 504, message: "Gateway Timeout" }), true);
  assert.equal(isRecoverableSimulationError(new Error("BCS serialization failed")), false);
});

test("prints a safe, readable simulation payload without wallet credentials", () => {
  const payload = webWalletSimulationPayload({
    rpcUrl: "https://rpc.example/v1",
    account: { accountAddress: "0xabc", privateKey: "must-not-leak" },
  }, {
    data: {
      function: "0xcafe::token_factory::create_apt_market",
      typeArguments: [],
      functionArguments: ["12", "100", "1", "1", "30"],
    },
  }, {
    rawTransaction: {
      sender: { toString: () => "0xabc" },
      sequence_number: 7n,
      max_gas_amount: 1_000_000n,
      gas_unit_price: 100n,
      expiration_timestamp_secs: 12345n,
      chain_id: { chainId: 241 },
    },
  });

  assert.deepEqual(payload, {
    endpoint: "https://rpc.example/v1/transactions/simulate?estimate_gas_unit_price=false&estimate_max_gas_amount=false&estimate_prioritized_gas_unit_price=false",
    function: "0xcafe::token_factory::create_apt_market",
    typeArguments: [],
    functionArguments: ["12", "100", "1", "1", "30"],
    sender: "0xabc",
    sequenceNumber: "7",
    maxGasAmount: "1000000",
    gasUnitPrice: "100",
    expirationTimestampSecs: "12345",
    chainId: 241,
  });
  assert.equal(JSON.stringify(payload).includes("must-not-leak"), false);
});

test("runs Web Wallet build, simulation, signing, submission, and confirmation in order", async () => {
  const calls = [];
  const transaction = { raw: true };
  const session = {
    account: { accountAddress: "0xabc", publicKey: "public-key" },
    aptos: {
      transaction: {
        build: {
          async simple(input) {
            calls.push(["build", input]);
            return transaction;
          },
        },
        simulate: {
          async simple(input) {
            calls.push(["simulate", input]);
            return [{ success: true, vm_status: "Executed successfully" }];
          },
        },
      },
      async signAndSubmitTransaction(input) {
        calls.push(["submit", input]);
        return { hash: "0x123" };
      },
      async waitForTransaction(input) {
        calls.push(["wait", input]);
        return { success: true };
      },
    },
  };
  const input = { data: { function: "0xcafe::market::create", functionArguments: [] } };

  const result = await submitWebWalletEntry(session, input);

  assert.equal(result.hash, "0x123");
  assert.deepEqual(calls.map(([name]) => name), ["build", "simulate", "submit", "wait"]);
  assert.deepEqual(calls[0][1], {
    sender: "0xabc",
    data: input.data,
    options: { maxGasAmount: 200_000 },
  });
  assert.deepEqual(calls[1][1], { signerPublicKey: "public-key", transaction });
});

test("rebuilds and submits with preset gas when simulation transport fails", async () => {
  const calls = [];
  const session = {
    account: { accountAddress: "0xabc", publicKey: "public-key" },
    aptos: {
      transaction: {
        build: {
          async simple(input) {
            calls.push(["build", input]);
            return { build: calls.filter(([name]) => name === "build").length };
          },
        },
        simulate: {
          async simple() {
            calls.push(["simulate"]);
            const error = new Error("Gateway Timeout");
            error.status = 504;
            throw error;
          },
        },
      },
      async signAndSubmitTransaction(input) {
        calls.push(["submit", input]);
        return { hash: "0x456" };
      },
      async waitForTransaction(input) {
        calls.push(["wait", input]);
        return { success: true };
      },
    },
  };
  const input = {
    data: {
      function: "0xcafe::token_factory::create_apt_market",
      functionArguments: ["12", "100", "1", "1", "30"],
    },
  };

  const result = await submitWebWalletEntry(session, input);

  assert.equal(result.hash, "0x456");
  assert.equal(result.simulation, undefined);
  assert.equal(result.simulationSkipped, "Gateway Timeout");
  assert.deepEqual(calls.map(([name]) => name), ["build", "simulate", "build", "submit", "wait"]);
  assert.equal(calls[0][1].options.maxGasAmount, 1_000_000);
  assert.deepEqual(calls[3][1].transaction, { build: 2 });
});

test("bounds Localnet simulation time before rebuilding and submitting", async () => {
  let builds = 0;
  const session = {
    network: "local",
    rpcUrl: "http://127.0.0.1:8080/v1",
    simulationTimeoutMs: 1,
    account: { accountAddress: "0xabc", publicKey: "public-key" },
    aptos: {
      transaction: {
        build: { async simple() { builds += 1; return { rawTransaction: {} }; } },
        simulate: { async simple() { return new Promise(() => {}); } },
      },
      async signAndSubmitTransaction() { return { hash: "0xtimeout" }; },
      async waitForTransaction() { return { hash: "0xtimeout", success: true }; },
    },
  };

  const result = await submitWebWalletEntry(session, {
    data: { function: "0xcafe::token_factory::create_apt_market", typeArguments: [], functionArguments: [] },
  });
  assert.equal(builds, 2);
  assert.match(result.simulationSkipped, /timed out/);
});

test("does not sign or submit when Web Wallet simulation fails", async () => {
  let submitted = false;
  const session = {
    account: { accountAddress: "0xabc", publicKey: "public-key" },
    aptos: {
      transaction: {
        build: { async simple() { return {}; } },
        simulate: { async simple() { return [{ success: false, vm_status: "Move abort" }]; } },
      },
      async signAndSubmitTransaction() { submitted = true; },
    },
  };

  await assert.rejects(submitWebWalletEntry(session, { data: {} }), /Move abort/);
  assert.equal(submitted, false);
});
