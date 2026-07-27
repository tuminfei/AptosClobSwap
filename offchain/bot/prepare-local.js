import { chmod, readFile, writeFile } from "node:fs/promises";
import {
  Account,
  Aptos,
  AptosConfig,
  Ed25519PrivateKey,
  Network,
} from "@aptos-labs/ts-sdk";

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || !process.argv[index + 1]) throw new Error(`Missing ${name}`);
  return process.argv[index + 1];
}

function optionalArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function accountFromSeed(seed) {
  const hex = BigInt(seed).toString(16).padStart(64, "0");
  const privateKey = new Ed25519PrivateKey(`ed25519-priv-0x${hex}`);
  return {
    account: Account.fromPrivateKey({ privateKey }),
    privateKey: privateKey.toString(),
  };
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

async function claimTradingFunds(aptos, moduleAddress, account) {
  const transaction = await aptos.transaction.build.simple({
    sender: account.accountAddress,
    data: {
      function: `${moduleAddress}::test_faucet::claim`,
      typeArguments: [],
      functionArguments: [],
    },
  });
  const pending = await aptos.signAndSubmitTransaction({ signer: account, transaction });
  const executed = await aptos.waitForTransaction({ transactionHash: pending.hash });
  if (!executed.success) throw new Error(`Test token claim failed: ${executed.vm_status}`);
}

async function waitForTransaction(restUrl, rawHash) {
  const hash = rawHash.startsWith("0x") ? rawHash : `0x${rawHash}`;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`${restUrl}/transactions/by_hash/${hash}`);
    if (response.ok) {
      const transaction = await response.json();
      if (transaction.type !== "pending_transaction") {
        if (!transaction.success) throw new Error(`Local funding failed: ${transaction.vm_status}`);
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Local funding confirmation timed out");
}

async function fundLocalAccount(deployment, address) {
  const endpoint = new URL("/mint", deployment.faucetUrl);
  endpoint.searchParams.set("amount", "1000000000");
  endpoint.searchParams.set("address", address);
  let lastError;
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    try {
      const response = await fetch(endpoint, { method: "POST" });
      const hashes = await response.json();
      if (!response.ok || !Array.isArray(hashes)) throw new Error("Local Faucet returned an invalid response");
      for (const hash of hashes) await waitForTransaction(deployment.restUrl, hash);
      return;
    } catch (error) {
      lastError = error;
      if (attempt < 10) await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`Local APT funding failed: ${lastError?.message ?? "unknown error"}`);
}

const deploymentPath = argument("--deployment");
const outputPath = argument("--output");
const statePath = argument("--state");
const memeStatePath = optionalArgument("--meme-state", `${statePath}.meme`);
const deployment = JSON.parse(await readFile(deploymentPath, "utf8"));
if (!deployment.configured || deployment.network !== "local") {
  throw new Error("Local Bot preparation requires a Localnet deployment config");
}

const maker = accountFromSeed(process.env.APTOS_LOCAL_BOT_MAKER_SEED ?? 639);
const taker = accountFromSeed(process.env.APTOS_LOCAL_BOT_TAKER_SEED ?? 640);
const aptos = new Aptos(new AptosConfig({
  network: Network.CUSTOM,
  fullnode: deployment.restUrl,
  faucet: deployment.faucetUrl,
  clientConfig: { http2: false },
}));

for (const actor of [maker, taker]) {
  await fundLocalAccount(deployment, actor.account.accountAddress.toString());
  await claimTradingFunds(aptos, deployment.moduleAddress, actor.account);
}

const values = {
  BOT_MODE: "live",
  BOT_NETWORK: "local",
  BOT_CONFIRM_LIVE: "LOCAL_ONLY",
  BOT_CLOB_ENABLED: process.env.BOT_CLOB_ENABLED ?? true,
  BOT_CHAIN_ID: deployment.chainId,
  BOT_REST_URL: deployment.restUrl,
  BOT_QUOTE_API: process.env.APTOS_LOCAL_APP_URL ?? "http://127.0.0.1:3000",
  BOT_MODULE_ADDRESS: deployment.moduleAddress,
  BOT_MARKET_ID: 0,
  BOT_ANCHOR_PRICE: 200,
  BOT_PRICE_SCALE: 100,
  BOT_TICK_SIZE: 10,
  BOT_LOT_SIZE: 10,
  BOT_FEE_BPS: 30,
  BOT_ORDER_SIZE: 100,
  BOT_TRADE_SIZE: 10,
  BOT_LEVELS: 2,
  BOT_SPREAD_BPS: 100,
  BOT_MIN_SPREAD_BPS: 50,
  BOT_MAX_SPREAD_BPS: 250,
  BOT_PRICE_VOLATILITY_TICKS: 2,
  BOT_PRICE_MEAN_REVERSION_BPS: 1500,
  BOT_MAX_CYCLE_MOVE_BPS: 500,
  BOT_LEVEL_JITTER_TICKS: 2,
  BOT_MIN_ORDER_LOTS: 5,
  BOT_MAX_ORDER_LOTS: 20,
  BOT_MIN_TRADE_LOTS: 1,
  BOT_MAX_TRADE_LOTS: 5,
  BOT_MAX_PRICE_DEVIATION_BPS: 2000,
  BOT_MAX_MATCH_LIMIT: 20,
  BOT_TRADE_PROBABILITY: 0.35,
  BOT_ORDER_INTERVAL_MS: process.env.BOT_ORDER_INTERVAL_MS ?? 2000,
  BOT_BATCH_ORDER_COUNT: process.env.BOT_BATCH_ORDER_COUNT ?? 50,
  BOT_ORDER_TX_BATCH_SIZE: process.env.BOT_ORDER_TX_BATCH_SIZE ?? 10,
  BOT_MAX_GAS_AMOUNT: process.env.BOT_MAX_GAS_AMOUNT ?? 200000,
  BOT_SIMULATION_TIMEOUT_MS: process.env.BOT_SIMULATION_TIMEOUT_MS ?? 2000,
  BOT_MAX_CYCLES: 0,
  BOT_SEED: 637,
  BOT_CLEANUP_ON_EXIT: true,
  BOT_STATE_FILE: statePath,
  BOT_MAKER_PRIVATE_KEY: maker.privateKey,
  BOT_TAKER_PRIVATE_KEY: taker.privateKey,
  BOT_MEME_ENABLED: process.env.BOT_MEME_ENABLED ?? true,
  BOT_MEME_TEMPLATE_ID: deployment.meme?.templateId ?? 0,
  BOT_MEME_INTERVAL_MS: process.env.BOT_MEME_INTERVAL_MS ?? 3000,
  BOT_MEME_MAX_CYCLES: process.env.BOT_MEME_MAX_CYCLES ?? 0,
  BOT_MEME_MAX_LAUNCHES: process.env.BOT_MEME_MAX_LAUNCHES ?? 0,
  BOT_MEME_BUY_PROBABILITY: process.env.BOT_MEME_BUY_PROBABILITY ?? 0.75,
  BOT_MEME_MIN_BUY_OCTAS: process.env.BOT_MEME_MIN_BUY_OCTAS ?? 50000,
  BOT_MEME_MAX_BUY_OCTAS: process.env.BOT_MEME_MAX_BUY_OCTAS ?? 150000,
  BOT_MEME_MIN_SELL_BPS: process.env.BOT_MEME_MIN_SELL_BPS ?? 1000,
  BOT_MEME_MAX_SELL_BPS: process.env.BOT_MEME_MAX_SELL_BPS ?? 3500,
  BOT_MEME_SLIPPAGE_BPS: process.env.BOT_MEME_SLIPPAGE_BPS ?? 500,
  BOT_MEME_DEADLINE_SECS: process.env.BOT_MEME_DEADLINE_SECS ?? 600,
  BOT_MEME_ROTATE_ON_GRADUATION: process.env.BOT_MEME_ROTATE_ON_GRADUATION ?? true,
  BOT_MEME_AUTO_GRADUATE: process.env.BOT_MEME_AUTO_GRADUATE ?? true,
  BOT_MEME_NAME_PREFIX: process.env.BOT_MEME_NAME_PREFIX ?? "Test Meme",
  BOT_MEME_SYMBOL_PREFIX: process.env.BOT_MEME_SYMBOL_PREFIX ?? "TME",
  BOT_MEME_SEED: process.env.BOT_MEME_SEED ?? 638,
  BOT_MEME_STATE_FILE: memeStatePath,
};
const contents = `${Object.entries(values).map(([key, value]) => `${key}=${shellQuote(value)}`).join("\n")}\n`;
await writeFile(outputPath, contents, { mode: 0o600 });
await chmod(outputPath, 0o600);

process.stdout.write(`${JSON.stringify({
  maker: maker.account.accountAddress.toString(),
  taker: taker.account.accountAddress.toString(),
})}\n`);
