import assert from "node:assert/strict";
import test from "node:test";
import {
  accountAddress,
  entryTransaction,
  networkLabel,
  normalizeNetwork,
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
