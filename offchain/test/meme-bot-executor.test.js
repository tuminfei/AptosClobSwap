import assert from "node:assert/strict";
import test from "node:test";
import { MemeBotExecutor } from "../bot/meme-executor.js";

test("builds Meme create, curve trade, and graduation payloads with shared roles", async () => {
  const submissions = [];
  const chain = {
    maker: { role: "maker" },
    taker: { role: "taker" },
    submit: async (account, moduleName, functionName, args) => {
      submissions.push({ account, moduleName, functionName, args });
      return { success: true, events: [] };
    },
  };
  const executor = new MemeBotExecutor({
    meme: {
      templateId: 9n,
      iconUri: "https://example.test/icon.png",
      projectUri: "https://example.test/",
    },
  }, () => {}, chain);

  await executor.createMeme({ name: "Test Meme", symbol: "TME9" });
  await executor.buy("7", 100n, 90n, 1_000);
  await executor.sell("7", 50n, 40n, 1_000);
  await executor.graduate("7");

  assert.deepEqual(submissions.map(({ account, functionName }) => [
    account.role,
    functionName,
  ]), [
    ["maker", "create_meme"],
    ["taker", "buy_exact_in"],
    ["taker", "sell_exact_in"],
    ["maker", "graduate"],
  ]);
  assert.deepEqual(submissions[0].args, [
    "9",
    "Test Meme",
    "TME9",
    "https://example.test/icon.png",
    "https://example.test/",
  ]);
});

test("decodes stable Meme lifecycle and curve views", async () => {
  const chain = {
    view: async (_moduleName, functionName) => {
      if (functionName === "launch_identity_info") {
        return ["2", "0", "0xlaunch", "0xcreator", "0xmetadata", "2", "1", "99"];
      }
      return [
        "1000000",
        "500000",
        "500000",
        "50000",
        "500000",
        "100",
        "2000",
        "10",
        "2",
      ];
    },
  };
  const executor = new MemeBotExecutor({ meme: {} }, () => {}, chain);

  assert.deepEqual(await executor.lifecycle("3"), {
    version: "2",
    templateId: "0",
    launchAddress: "0xlaunch",
    creator: "0xcreator",
    metadataAddress: "0xmetadata",
    status: 2,
    pauseReason: 1,
    createdAtSecs: "99",
  });
  assert.equal((await executor.curve("3")).graduationAptThreshold, "500000");
});

test("reads the trader Meme inventory from the primary fungible store", async () => {
  let input;
  const chain = {
    viewAt: async (...args) => {
      input = args;
      return ["123456"];
    },
  };
  const executor = new MemeBotExecutor({ meme: {} }, () => {}, chain);

  assert.equal(await executor.assetBalance("0x2", "0xmeta"), 123456n);
  assert.deepEqual(input, [
    "0x1::primary_fungible_store::balance",
    ["0x2", "0xmeta"],
    ["0x1::fungible_asset::Metadata"],
  ]);
});
