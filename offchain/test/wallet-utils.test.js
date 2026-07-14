import assert from "node:assert/strict";
import test from "node:test";
import {
  accountAddress,
  configuredWalletNetwork,
  entryTransaction,
  networkLabel,
  normalizeNetwork,
  shouldConfigureWalletNetwork,
  submitEntryWithWallet,
  tokenPublicationArguments,
  walletNetworkMatches,
  walletNetworkName,
} from "../../frontend/wallet-utils.mjs";

test("normalizes supported wallet networks and migrates legacy labels", () => {
  assert.equal(normalizeNetwork("DEVNET"), "devnet");
  assert.equal(normalizeNetwork("Local reference"), "devnet");
  assert.equal(networkLabel("mainnet"), "Mainnet");
});

test("normalizes wallet account addresses", () => {
  assert.equal(accountAddress({ address: { toString: () => "0xabc" } }), "0xabc");
  assert.equal(accountAddress(null), null);
});

test("compares AIP-62 wallet networks with the configured deployment", () => {
  assert.equal(walletNetworkName({ name: "Mainnet" }), "mainnet");
  assert.equal(walletNetworkName({ name: "aptos:devnet" }), "devnet");
  assert.equal(walletNetworkName({ name: "localnet" }), "local");
  assert.equal(walletNetworkName({ name: "Movement" }), null);
  assert.equal(walletNetworkMatches({ name: "Devnet" }, "devnet"), true);
  assert.equal(walletNetworkMatches({ name: "Mainnet" }, "devnet"), false);
});

test("only reconfigures a wallet when its network differs", () => {
  assert.equal(shouldConfigureWalletNetwork({ name: "Devnet" }, "devnet"), false);
  assert.equal(shouldConfigureWalletNetwork({ name: "Mainnet" }, "devnet"), true);
});

test("builds wallet network info without injecting a DApp RPC URL", () => {
  assert.deepEqual(configuredWalletNetwork("devnet", "241"), {
    name: "devnet",
    chainId: 241,
  });
  assert.throws(() => configuredWalletNetwork("devnet", "invalid"), /chain ID/);
});

test("builds wallet-standard entry function input", () => {
  assert.deepEqual(entryTransaction("0xcafe", "swap_exact_in", ["0", true, "220"]), {
    data: {
      function: "0xcafe::swap_router::swap_exact_in",
      typeArguments: [],
      functionArguments: ["0", true, "220"],
    },
  });
  assert.equal(
    entryTransaction("0xcafe", "claim", [], "test_faucet").data.function,
    "0xcafe::test_faucet::claim",
  );
});

test("builds backward-compatible token-only publication arguments", () => {
  assert.deepEqual(tokenPublicationArguments({
    name: "Example Token",
    symbol: "EXT",
    decimals: 8,
    initialSupply: "100000000",
    iconUri: "https://example.com/icon.png",
    projectUri: "https://example.com",
  }), [
    "Example Token",
    "EXT",
    8,
    "100000000",
    "https://example.com/icon.png",
    "https://example.com",
    false,
    "1",
    "1",
    "1",
    "0",
  ]);
});

test("submits only an entry payload through the wallet v1.1 feature", async () => {
  let received;
  const feature = {
    version: "1.1.0",
    async signAndSubmitTransaction(input) {
      received = input;
      return { status: "Approved", args: { hash: "0x123" } };
    },
  };
  const transaction = entryTransaction("0xcafe", "claim", ["7"], "token_factory");

  assert.deepEqual(await submitEntryWithWallet(feature, transaction), { hash: "0x123" });
  assert.deepEqual(received, { payload: transaction.data });
});

test("does not fall back to DApp transaction construction for old wallets", async () => {
  await assert.rejects(
    submitEntryWithWallet({ version: "1.0.0" }, entryTransaction("0xcafe", "claim", [])),
    /version 1\.1\.0/,
  );
  await assert.rejects(
    submitEntryWithWallet({
      version: "1.1.0",
      async signAndSubmitTransaction() { return { status: "Rejected" }; },
    }, entryTransaction("0xcafe", "claim", [])),
    /rejected/,
  );
});
