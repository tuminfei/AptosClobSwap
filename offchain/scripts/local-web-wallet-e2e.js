import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  createWebWalletSession,
  submitWebWalletEntry,
  verifyWebWalletSession,
  webWalletMaxGasAmount,
} from "../../frontend/web-wallet.mjs";
import { buildGasReport } from "../src/gas-report.js";

const projectDir = resolve(import.meta.dirname, "../..");
const deploymentPath = resolve(process.env.LOCAL_E2E_DEPLOYMENT ?? `${projectDir}/.localnet/deployment.json`);
const deployment = JSON.parse(await readFile(deploymentPath, "utf8"));
const appUrl = (process.env.LOCAL_E2E_APP_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const gasReportPath = resolve(
  process.env.LOCAL_E2E_GAS_REPORT
    ?? `${projectDir}/.localnet/meme-v2-gas-report.json`,
);
const moduleAddress = deployment.moduleAddress;
const marketId = String(deployment.market?.id ?? "0");
const runId = Date.now().toString(36).slice(-7).toUpperCase();
const gasRecords = [];

assert.equal(deployment.network, "local", "Local Web Wallet E2E requires a Localnet deployment");
assert.match(moduleAddress, /^0x[0-9a-f]+$/i, "deployment module address is invalid");

function privateKeyFromSeed(value) {
  return `ed25519-priv-0x${BigInt(value).toString(16).padStart(64, "0")}`;
}

function session(seed) {
  return createWebWalletSession({
    network: "local",
    rpcUrl: deployment.restUrl,
    privateKey: privateKeyFromSeed(seed),
  });
}

async function requestJson(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${url} failed (${response.status}): ${JSON.stringify(body)}`);
  return body;
}

async function step(name, action) {
  const started = Date.now();
  process.stdout.write(`\n[RUN ] ${name}\n`);
  try {
    const value = await action();
    process.stdout.write(`[PASS] ${name} (${Date.now() - started} ms)\n`);
    return value;
  } catch (error) {
    process.stderr.write(`[FAIL] ${name}: ${error?.stack ?? error}\n`);
    throw error;
  }
}

function entry(moduleName, functionName, args = []) {
  return {
    data: {
      function: `${moduleAddress}::${moduleName}::${functionName}`,
      typeArguments: [],
      functionArguments: args,
    },
  };
}

async function submit(
  actor,
  moduleName,
  functionName,
  args = [],
  gasScenario = null,
) {
  const functionId = `${moduleAddress}::${moduleName}::${functionName}`;
  const result = await submitWebWalletEntry(
    actor,
    entry(moduleName, functionName, args),
  );
  assert.equal(result.committed?.success, true, `${moduleName}::${functionName} did not commit successfully`);
  if (gasScenario) {
    gasRecords.push({
      scenario: gasScenario,
      function: functionId,
      transactionHash: result.committed.hash,
      gasUsed: String(result.committed.gas_used),
      maxGasAmount: String(webWalletMaxGasAmount(functionId)),
    });
  }
  return result.committed;
}

async function view(actor, moduleName, functionName, args = []) {
  return actor.aptos.viewJson({
    payload: {
      function: `${moduleAddress}::${moduleName}::${functionName}`,
      typeArguments: [],
      functionArguments: args,
    },
  });
}

async function scalar(actor, moduleName, functionName, args = []) {
  const result = await view(actor, moduleName, functionName, args);
  return String(result[0]);
}

async function vaultBalance(actor, owner, asset) {
  const [available, reserved] = await Promise.all([
    scalar(actor, "swap_vault", "available_balance", [owner, asset]),
    scalar(actor, "swap_vault", "reserved_balance", [owner, asset]),
  ]);
  return { available: BigInt(available), reserved: BigInt(reserved) };
}

async function fundApt(actor, minimumOctas = 1_000_000_000n) {
  let funded = 0n;
  while (funded < minimumOctas) {
    const result = await requestJson(`${appUrl}/v1/faucet/apt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: actor.address }),
    });
    const amount = BigInt(result.amount);
    assert(amount > 0n);
    funded += amount;
  }
}

function event(transaction, suffix) {
  return transaction.events?.find((candidate) => String(candidate.type).endsWith(suffix));
}

const trader = session(process.env.LOCAL_E2E_TRADER_SEED ?? 641);
const maker = session(process.env.LOCAL_E2E_MAKER_SEED ?? 642);
const baseAsset = deployment.assets.base.address;
const quoteAsset = deployment.assets.quote.address;
const memeTemplateId = String(deployment.meme?.templateId ?? "0");
const meme = {
  launchId: null,
  metadataAddress: null,
  marketId: null,
  boughtAmount: 0n,
};
const retryMeme = {
  launchId: null,
  marketId: null,
};

await step("application, deployment, and Web Wallet verification", async () => {
  assert.deepEqual(await requestJson(`${appUrl}/health`), { status: "ok" });
  const config = await requestJson(`${appUrl}/v1/config`);
  assert.equal(config.moduleAddress, moduleAddress);
  const [traderIdentity, makerIdentity] = await Promise.all([
    verifyWebWalletSession(trader, "local"),
    verifyWebWalletSession(maker, "local"),
  ]);
  assert.equal(traderIdentity.chainId, deployment.chainId);
  assert.equal(makerIdentity.chainId, deployment.chainId);
  assert.notEqual(traderIdentity.address, makerIdentity.address);
  process.stdout.write(`       trader=${traderIdentity.address}\n       maker=${makerIdentity.address}\n`);
});

await step("Localnet APT Faucet funds both Web Wallet signers", async () => {
  await fundApt(trader);
  await fundApt(maker);
});

await step("trading Faucet claims wallet and Vault balances", async () => {
  await submit(trader, "test_faucet", "claim");
  await submit(maker, "test_faucet", "claim");
  const balances = await view(trader, "test_faucet", "balances", [trader.address]);
  balances.forEach((value) => assert(BigInt(value) > 0n));
});

await step("Vault deposit and withdrawal preserve available accounting", async () => {
  const before = await vaultBalance(trader, trader.address, baseAsset);
  await submit(trader, "swap_vault", "deposit", [baseAsset, "100"]);
  const deposited = await vaultBalance(trader, trader.address, baseAsset);
  assert.equal(deposited.available, before.available + 100n);
  await submit(trader, "swap_vault", "withdraw", [baseAsset, "40"]);
  const withdrawn = await vaultBalance(trader, trader.address, baseAsset);
  assert.equal(withdrawn.available, before.available + 60n);
});

await step("POST_ONLY maker order reserves funds and cancellation releases them", async () => {
  const clientOrderId = `web-e2e-${runId}`;
  const before = await vaultBalance(trader, trader.address, quoteAsset);
  const placed = await submit(trader, "swap_router", "place_limit_order_with_client_id", [marketId, "10", "10", true, true, clientOrderId, 20]);
  const placedEvent = event(placed, "::swap_events::OrderPlaced");
  assert(placedEvent, "OrderPlaced event is missing");
  assert.equal(String(placedEvent.data.cancelled), "false");
  const reserved = await vaultBalance(trader, trader.address, quoteAsset);
  assert(reserved.reserved > before.reserved);
  await submit(trader, "swap_router", "cancel_order_by_client_id", [marketId, clientOrderId]);
  const cancelled = await vaultBalance(trader, trader.address, quoteAsset);
  assert.equal(cancelled.reserved, before.reserved);
});

async function depth() {
  const current = await requestJson(`${appUrl}/v1/markets/${marketId}/depth?limit=5`);
  assert(current.bids.length > 0 && current.asks.length > 0, "Bot must provide bid and ask liquidity");
  return current;
}

await step("Exact-in Web Wallet buy consumes order-book asks", async () => {
  const book = await depth();
  const limit = (BigInt(book.asks[0].price) + 109n) / 10n * 10n;
  const transaction = await submit(trader, "swap_router", "swap_exact_in", [marketId, true, "100", "10", limit.toString(), 20]);
  const swap = event(transaction, "::swap_events::SwapExecuted");
  assert(swap && String(swap.data.is_buy) === "true" && String(swap.data.is_exact_out) === "false");
});

await step("Exact-in Web Wallet sell consumes order-book bids", async () => {
  const book = await depth();
  const limit = (BigInt(book.bids[0].price) > 100n ? BigInt(book.bids[0].price) - 100n : 10n) / 10n * 10n;
  const transaction = await submit(trader, "swap_router", "swap_exact_in", [marketId, false, "10", "1", (limit || 10n).toString(), 20]);
  const swap = event(transaction, "::swap_events::SwapExecuted");
  assert(swap && String(swap.data.is_buy) === "false");
});

await step("Exact-out Web Wallet buy receives the requested lot", async () => {
  const book = await depth();
  const limit = (BigInt(book.asks[0].price) + 109n) / 10n * 10n;
  const transaction = await submit(trader, "swap_router", "swap_exact_out", [marketId, true, "10", "1000", limit.toString(), 20]);
  const swap = event(transaction, "::swap_events::SwapExecuted");
  assert(swap && String(swap.data.is_exact_out) === "true");
  assert.equal(String(swap.data.amount_out), "10");
});

await step("unsupported Exact-out sell is rejected during simulation", async () => {
  await assert.rejects(
    submitWebWalletEntry(trader, entry("swap_router", "swap_exact_out", [marketId, false, "10", "1000", "10", 20])),
    /simulation failed/i,
  );
});

await step("token-only creation, mint, and later APT market creation", async () => {
  const tokenId = await scalar(trader, "token_factory", "token_count");
  const marketCount = BigInt(await scalar(trader, "swap_market_registry", "market_count"));
  await submit(trader, "token_factory", "create_token", [`Web E2E ${runId}`, `W${runId}`, 6, "1000000000", "", ""]);
  const [metadata, creator, decimals] = await view(trader, "token_factory", "token_info", [tokenId]);
  assert.equal(String(creator).toLowerCase(), trader.address.toLowerCase());
  assert.equal(Number(decimals), 6);
  await submit(trader, "token_factory", "mint", [metadata, maker.address, "1000000"]);
  await submit(trader, "token_factory", "create_apt_market", [tokenId, "100000000", "10000", "10000", "30"]);
  assert.equal(BigInt(await scalar(trader, "swap_market_registry", "market_count")), marketCount + 1n);
});

await step("atomic token and APT market creation uses the Web Wallet gas profile", async () => {
  const tokenCount = BigInt(await scalar(trader, "token_factory", "token_count"));
  const marketCount = BigInt(await scalar(trader, "swap_market_registry", "market_count"));
  await submit(trader, "token_factory", "create_token_and_apt_market", [`Atomic E2E ${runId}`, `A${runId}`, 6, "1000000000", "", "", "100000000", "10000", "10000", "30"]);
  assert.equal(BigInt(await scalar(trader, "token_factory", "token_count")), tokenCount + 1n);
  assert.equal(BigInt(await scalar(trader, "swap_market_registry", "market_count")), marketCount + 1n);
});

await step("Web Wallet creates a Meme from the Localnet economic template", async () => {
  meme.launchId = await scalar(trader, "meme_registry", "launch_count");
  const transaction = await submit(trader, "meme_launchpad", "create_meme", [
    memeTemplateId,
    `Web Meme ${runId}`,
    `M${runId}`,
    "",
    "",
  ], "create_meme");
  const created = event(transaction, "::meme_events::MemeCreated");
  assert(created, "MemeCreated event is missing");
  assert.equal(String(created.data.launch_id), meme.launchId);
  meme.metadataAddress = await scalar(
    trader,
    "meme_registry",
    "metadata_address",
    [meme.launchId],
  );
});

await step("Web Wallet buys and sells against the Meme bonding curve", async () => {
  const deadline = String(Math.floor(Date.now() / 1_000) + 600);
  const buyQuote = await view(trader, "meme_launchpad", "quote_buy", [meme.launchId, "100000"]);
  const bought = await submit(trader, "meme_launchpad", "buy_exact_in", [
    meme.launchId,
    "100000",
    String(buyQuote[0]),
    deadline,
  ], "curve_buy");
  const buyEvent = event(bought, "::meme_events::CurveTrade");
  assert(buyEvent && String(buyEvent.data.is_buy) === "true");
  meme.boughtAmount = BigInt(buyEvent.data.amount_out);
  assert(meme.boughtAmount > 4n);

  const sellAmount = (meme.boughtAmount / 4n).toString();
  const sellQuote = await view(trader, "meme_launchpad", "quote_sell", [
    meme.launchId,
    sellAmount,
  ]);
  const sold = await submit(trader, "meme_launchpad", "sell_exact_in", [
    meme.launchId,
    sellAmount,
    String(sellQuote[0]),
    deadline,
  ], "curve_sell");
  const sellEvent = event(sold, "::meme_events::CurveTrade");
  assert(sellEvent && String(sellEvent.data.is_buy) === "false");

  const portfolio = await requestJson(`${appUrl}/v1/wallet/balances?owner=${trader.address}`);
  const asset = portfolio.assets.find(
    (candidate) => candidate.asset.toLowerCase().replace(/^0x0+/, "0x")
      === meme.metadataAddress.toLowerCase().replace(/^0x0+/, "0x"),
  );
  assert(asset, "Pre-graduation Meme asset is missing from the wallet portfolio");
  assert(BigInt(asset.wallet) > 0n);
});

await step("threshold buy graduates atomically and exposes its CLOB market", async () => {
  const deadline = String(Math.floor(Date.now() / 1_000) + 600);
  const graduationBuy = "1000000";
  const quote = await view(trader, "meme_launchpad", "quote_buy", [
    meme.launchId,
    graduationBuy,
  ]);
  const transaction = await submit(
    trader,
    "meme_launchpad",
    "buy_exact_in_and_graduate",
    [meme.launchId, graduationBuy, String(quote[0]), deadline],
    "automatic_graduation",
  );
  const graduated = event(transaction, "::meme_events::MemeGraduated");
  assert(graduated, "MemeGraduated event is missing");
  meme.marketId = String(graduated.data.market_id);
  assert.equal(await scalar(trader, "meme_launchpad", "status", [meme.launchId]), "4");
  const marketOption = await view(trader, "meme_launchpad", "market_id", [meme.launchId]);
  assert.equal(String(marketOption[0]?.vec?.[0] ?? marketOption[0]), meme.marketId);

  const detail = await requestJson(`${appUrl}/v1/memes/${meme.launchId}`);
  assert.equal(detail.status, "clob_active");
  assert.equal(detail.marketId, meme.marketId);
  let marketDiscovered = false;
  for (let attempt = 0; attempt < 30 && !marketDiscovered; attempt += 1) {
    const markets = await requestJson(`${appUrl}/v1/markets`);
    marketDiscovered = markets.markets.some(
      (candidate) => String(candidate.id) === meme.marketId,
    );
    if (!marketDiscovered) await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  assert(marketDiscovered, "Graduated CLOB market was not discovered by the frontend API");
});

await step("graduated Meme executes an IOC trade on its CLOB market", async () => {
  const deposited = 1_000n;
  await submit(trader, "swap_vault", "deposit", [
    meme.metadataAddress,
    deposited.toString(),
  ]);
  let book = { bids: [] };
  for (let attempt = 0; attempt < 30 && book.bids.length === 0; attempt += 1) {
    book = await requestJson(
      `${appUrl}/v1/markets/${meme.marketId}/depth?limit=5`,
    );
    if (book.bids.length === 0) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
    }
  }
  assert(book.bids.length > 0, "Graduated market has no seeded bid liquidity");
  const transaction = await submit(trader, "swap_router", "swap_exact_in", [
    meme.marketId,
    false,
    deposited.toString(),
    "1",
    String(book.bids[0].price),
    20,
  ], "post_graduation_clob_ioc");
  const swap = event(transaction, "::swap_events::SwapExecuted");
  assert(swap && String(swap.data.is_buy) === "false");
});

await step("permissionless graduation succeeds as a retryable transaction", async () => {
  retryMeme.launchId = await scalar(trader, "meme_registry", "launch_count");
  await submit(trader, "meme_launchpad", "create_meme", [
    memeTemplateId,
    `Retry Meme ${runId}`,
    `R${runId}`,
    "",
    "",
  ]);
  const deadline = String(Math.floor(Date.now() / 1_000) + 600);
  const thresholdBuy = "1000000";
  const quote = await view(trader, "meme_launchpad", "quote_buy", [
    retryMeme.launchId,
    thresholdBuy,
  ]);
  await submit(trader, "meme_launchpad", "buy_exact_in", [
    retryMeme.launchId,
    thresholdBuy,
    String(quote[0]),
    deadline,
  ]);
  assert.equal(
    await scalar(trader, "meme_launchpad", "status", [retryMeme.launchId]),
    "2",
  );
  const transaction = await submit(
    maker,
    "meme_launchpad",
    "graduate",
    [retryMeme.launchId],
    "permissionless_graduation",
  );
  const graduated = event(transaction, "::meme_events::MemeGraduated");
  assert(graduated, "Permissionless MemeGraduated event is missing");
  retryMeme.marketId = String(graduated.data.market_id);
});

await step("frontend read APIs expose the Web Wallet activity", async () => {
  const paths = [
    "/v1/markets",
    `/v1/markets/${marketId}/status`,
    `/v1/markets/${marketId}/depth?limit=5`,
    `/v1/markets/${marketId}/trades?limit=10`,
    `/v1/markets/${marketId}/candles?interval=1m&limit=20`,
    `/v1/markets/${marketId}/orders?owner=${trader.address}&limit=100`,
    `/v1/vault/balance?owner=${trader.address}&asset=${baseAsset}`,
    "/v1/memes",
    `/v1/memes/${meme.launchId}/trades?limit=10`,
    `/v1/memes/${meme.launchId}/progress`,
  ];
  for (const path of paths) await requestJson(`${appUrl}${path}`);
});

const gasReport = buildGasReport({
  network: deployment.network,
  chainId: deployment.chainId,
  moduleAddress,
  templateId: memeTemplateId,
  trader: trader.address,
  automaticGraduationMarketId: meme.marketId,
  permissionlessGraduationMarketId: retryMeme.marketId,
}, gasRecords);
await mkdir(dirname(gasReportPath), { recursive: true });
await writeFile(gasReportPath, `${JSON.stringify(gasReport, null, 2)}\n`);

process.stdout.write(
  `\nLocal Web Wallet E2E passed for ${trader.address}.\nGas report: ${gasReportPath}\n`,
);
