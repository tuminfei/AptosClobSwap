import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildDepth, quoteExactIn, quoteExactOut, QuoteError } from "./quote.js";
import { ChainProjection } from "./chain-projection.js";
import { ClobSqliteStore } from "./clob-sqlite-store.js";
import { buildCandles, CANDLE_INTERVALS } from "./candles.js";
import { buildDashboard, isDashboardWindow } from "./dashboard.js";
import { projectOwnerOrders } from "./owner-orders.js";
import { buildWalletPortfolio } from "./wallet-balances.js";
import { MemeProjection } from "./meme-projection.js";
import { MemeSqliteStore } from "./meme-sqlite-store.js";
import { MemeReadError, MemeReadService } from "./meme-read-service.js";
import { buildProjectionHealth } from "./projection-health.js";

const defaultSnapshot = fileURLToPath(new URL("../data/orderbook.example.json", import.meta.url));
const frontendFiles = new Map([
  ["/", [fileURLToPath(new URL("../../frontend/dist/index.html", import.meta.url)), "text/html; charset=utf-8"]],
  ["/styles.css", [fileURLToPath(new URL("../../frontend/dist/styles.css", import.meta.url)), "text/css; charset=utf-8"]],
  ["/app.js", [fileURLToPath(new URL("../../frontend/dist/app.js", import.meta.url)), "text/javascript; charset=utf-8"]],
]);
const frontendDist = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));
const snapshotPath = process.env.ORDERBOOK_SNAPSHOT ?? defaultSnapshot;
const deploymentConfigPath = process.env.DEPLOYMENT_CONFIG;
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? "3000");
function loadAptosApiKey() {
  const directValue = process.env.NODE_API_KEY ?? process.env.APTOS_API_KEY;
  if (directValue) return directValue;
  const secretFile = process.env.NODE_API_KEY_FILE;
  if (!secretFile) return undefined;
  const value = readFileSync(secretFile, "utf8").trim();
  return value || undefined;
}

const aptosApiKey = loadAptosApiKey();
const projectionHistoryLimit = process.env.CHAIN_PROJECTION_HISTORY_LIMIT ?? "1000";
const projectionSqlitePath = process.env.PROJECTION_SQLITE_PATH?.trim()
  || process.env.MEME_SQLITE_PATH?.trim()
  || null;

function isUpstreamTimeout(error) {
  return error?.name === "TimeoutError" || error?.name === "AbortError";
}

function normalizeAccountAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(address)) return null;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

function aptosFetch(url, options = {}) {
  const headers = new Headers(options.headers);
  if (aptosApiKey) headers.set("authorization", `Bearer ${aptosApiKey}`);
  return fetch(url, { ...options, headers });
}

async function loadSnapshot() {
  return JSON.parse(await readFile(snapshotPath, "utf8"));
}

async function loadDeploymentConfig() {
  if (!deploymentConfigPath) return { configured: false };
  const deployment = JSON.parse(await readFile(deploymentConfigPath, "utf8"));
  return { configured: true, ...deployment };
}

let chainProjection = null;
let chainProjectionKey = null;
let chainProjectionStore = null;
let marketDiscovery = null;
let discoveredMarkets = null;
let marketDiscoveryExpiresAt = 0;
const assetMetadataCache = new Map();
let memeProjection = null;
let memeProjectionKey = null;
let memeProjectionStore = null;
let memeReadService = null;
let memeReadServiceKey = null;

async function viewFunction(deployment, moduleName, functionName, args = []) {
  return viewFunctionAt(
    deployment,
    `${deployment.moduleAddress}::${moduleName}::${functionName}`,
    args,
  );
}

async function viewFunctionAt(deployment, functionId, args = [], typeArguments = []) {
  const response = await aptosFetch(`${deployment.restUrl}/view`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      function: functionId,
      type_arguments: typeArguments,
      arguments: args,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${functionId} view failed with ${response.status}`);
  return response.json();
}

async function discoverMarkets(deployment) {
  const [count] = await viewFunction(deployment, "swap_market_registry", "market_count");
  return Promise.all(Array.from({ length: Number(count) }, async (_, index) => {
    const id = String(index);
    const [info, engine] = await Promise.all([
      viewFunction(deployment, "swap_market_registry", "market_info", [id]),
      viewFunction(deployment, "swap_router", "market_engine_address", [id]),
    ]);
    const [baseAsset, quoteAsset, priceScale, sizeScale, tickSize, lotSize, feeBps, enabled, baseDecimals, quoteDecimals] = info;
    return {
      id,
      engineAddress: engine[0],
      baseAsset,
      quoteAsset,
      priceScale,
      sizeScale,
      tickSize,
      lotSize,
      feeBps,
      enabled: Boolean(enabled),
      baseDecimals: Number(baseDecimals),
      quoteDecimals: Number(quoteDecimals),
    };
  }));
}

async function discoverMarketsCached(deployment) {
  if (discoveredMarkets && Date.now() < marketDiscoveryExpiresAt) return discoveredMarkets;
  if (!marketDiscovery) {
    marketDiscovery = discoverMarkets(deployment)
      .then((markets) => {
        discoveredMarkets = markets;
        marketDiscoveryExpiresAt = Date.now() + 10_000;
        return markets;
      })
      .catch((error) => {
        marketDiscoveryExpiresAt = Date.now() + 2_000;
        if (discoveredMarkets) return discoveredMarkets;
        throw error;
      })
      .finally(() => {
        marketDiscovery = null;
      });
  }
  return discoveredMarkets ?? marketDiscovery;
}

async function loadAssetMetadata(deployment, asset) {
  if (assetMetadataCache.has(asset)) return assetMetadataCache.get(asset);
  const request = aptosFetch(`${deployment.restUrl}/accounts/${asset}/resource/0x1::fungible_asset::Metadata`, {
    signal: AbortSignal.timeout(8_000),
  }).then(async (response) => {
    if (!response.ok) {
      const fallback = `${asset.slice(0, 6)}...${asset.slice(-4)}`;
      return { name: fallback, symbol: fallback, decimals: 0, iconUri: "", projectUri: "" };
    }
    const resource = await response.json();
    return {
      name: resource.data?.name ?? resource.data?.symbol ?? `${asset.slice(0, 6)}...${asset.slice(-4)}`,
      symbol: resource.data?.symbol ?? `${asset.slice(0, 6)}...${asset.slice(-4)}`,
      decimals: Number(resource.data?.decimals ?? 0),
      iconUri: resource.data?.icon_uri ?? "",
      projectUri: resource.data?.project_uri ?? "",
    };
  }).catch(() => ({
    name: `${asset.slice(0, 6)}...${asset.slice(-4)}`,
    symbol: `${asset.slice(0, 6)}...${asset.slice(-4)}`,
    decimals: 0,
    iconUri: "",
    projectUri: "",
  }));
  assetMetadataCache.set(asset, request);
  return request;
}

function loadMemeReadService(deployment) {
  const key = JSON.stringify([
    deployment.restUrl,
    deployment.moduleAddress,
    deployment.network,
    deployment.ledgerVersion,
    deployment.indexerUrl,
    projectionSqlitePath,
  ]);
  if (!memeProjection || memeProjectionKey !== key) {
    memeProjectionStore?.close();
    memeProjectionStore = projectionSqlitePath
      ? new MemeSqliteStore({
          filename: projectionSqlitePath,
          processorName: [
            "meme-v2",
            deployment.network,
            deployment.chainId,
            deployment.moduleAddress.toLowerCase(),
          ].join(":"),
          moduleAddress: deployment.moduleAddress,
          deploymentVersion: deployment.ledgerVersion ?? "0",
        })
      : null;
    memeProjection = new MemeProjection({
      ...deployment,
      apiKey: aptosApiKey,
      memeHistoryLimit: process.env.MEME_PROJECTION_HISTORY_LIMIT ?? "10000",
    }, aptosFetch, memeProjectionStore);
    memeProjectionKey = key;
  }
  if (!memeReadService || memeReadServiceKey !== key) {
    memeReadService = new MemeReadService({
      view: (moduleName, functionName, args = []) =>
        viewFunction(deployment, moduleName, functionName, args),
      loadMetadata: (asset) => loadAssetMetadata(deployment, asset),
      projection: memeProjection,
    });
    memeReadServiceKey = key;
  }
  return memeReadService;
}

async function configuredMemeService() {
  const deployment = await loadDeploymentConfig();
  if (!deployment.configured || !deployment.restUrl || !deployment.moduleAddress) {
    throw new MemeReadError("NOT_CONFIGURED", "deployment is not configured");
  }
  return loadMemeReadService(deployment);
}

async function loadMarketsForFrontend() {
  const deployment = await loadDeploymentConfig();
  if (!deployment.configured || !deployment.restUrl || !deployment.moduleAddress) return [];
  const markets = await discoverMarketsCached(deployment);
  return Promise.all(markets.map(async (market) => {
    const [base, quote] = await Promise.all([
      loadAssetMetadata(deployment, market.baseAsset),
      loadAssetMetadata(deployment, market.quoteAsset),
    ]);
    return {
      ...market,
      baseSymbol: base.symbol,
      quoteSymbol: quote.symbol,
      baseDecimals: Number(market.baseDecimals ?? base.decimals),
      quoteDecimals: Number(market.quoteDecimals ?? quote.decimals),
    };
  }));
}

async function loadMarketSnapshot() {
  const deployment = await loadDeploymentConfig();
  if (
    deployment.configured
    && deployment.restUrl
    && deployment.moduleAddress
  ) {
    const markets = await discoverMarketsCached(deployment);
    if (markets.length === 0) {
      return {
        ledgerVersion: String(deployment.ledgerVersion ?? "0"),
        markets: {},
        trades: {},
        orders: {},
      };
    }
    const projectionKey = JSON.stringify([
      deployment.restUrl,
      deployment.moduleAddress,
      deployment.network,
      deployment.chainId,
      deployment.ledgerVersion ?? "recent",
      projectionSqlitePath,
    ]);
    if (!chainProjection || projectionKey !== chainProjectionKey) {
      chainProjectionStore?.close();
      chainProjectionStore = projectionSqlitePath
        ? new ClobSqliteStore({
            filename: projectionSqlitePath,
            processorName: [
              "clob",
              deployment.network,
              deployment.chainId,
              deployment.moduleAddress.toLowerCase(),
            ].join(":"),
            moduleAddress: deployment.moduleAddress,
            deploymentVersion: deployment.ledgerVersion ?? "0",
          })
        : null;
      chainProjection = new ChainProjection({
        ...deployment,
        markets,
        apiKey: aptosApiKey,
        historyLimit: projectionHistoryLimit,
      }, aptosFetch, chainProjectionStore);
      chainProjectionKey = projectionKey;
    }
    chainProjection.updateMarkets(markets);
    const live = await chainProjection.snapshot(1_500);
    return {
      ledgerVersion: live.ledgerVersion,
      markets: live.markets,
      trades: live.trades,
      orders: live.orders,
    };
  }
  return loadSnapshot();
}

async function loadMarketStatus(marketId) {
  const deployment = await loadDeploymentConfig();
  if (deployment.configured && deployment.restUrl && deployment.moduleAddress) {
    const result = await viewFunction(deployment, "swap_market_registry", "market_enabled", [marketId]);
    return Boolean(result[0]);
  }
  return true;
}

async function loadWalletPortfolio(owner) {
  const deployment = await loadDeploymentConfig();
  if (!deployment.configured) throw new QuoteError("NOT_CONFIGURED", "deployment is not configured");
  const markets = await loadMarketsForFrontend();
  let memeAssets = [];
  try {
    const [countValue] = await viewFunction(deployment, "meme_registry", "launch_count");
    const count = BigInt(countValue);
    const addresses = [];
    for (let offset = 0n; offset < count; offset += 100n) {
      const page = await viewFunction(
        deployment,
        "meme_registry",
        "metadata_addresses",
        [offset.toString(), "100"],
      );
      addresses.push(...page);
    }
    memeAssets = await Promise.all(addresses.map(async (asset) => {
      const metadata = await loadAssetMetadata(deployment, asset);
      return { asset, symbol: metadata.symbol, decimals: metadata.decimals };
    }));
  } catch {
    // Deployments created before Meme V2 still expose the original wallet API.
  }
  return buildWalletPortfolio(owner, markets, async (asset) => {
    const [[wallet], [vaultAvailable], [vaultReserved]] = await Promise.all([
      viewFunctionAt(
        deployment,
        "0x1::primary_fungible_store::balance",
        [owner, asset],
        ["0x1::fungible_asset::Metadata"],
      ),
      viewFunction(deployment, "swap_vault", "available_balance", [owner, asset]),
      viewFunction(deployment, "swap_vault", "reserved_balance", [owner, asset]),
    ]);
    return {
      wallet: String(wallet ?? "0"),
      vaultAvailable: String(vaultAvailable ?? "0"),
      vaultReserved: String(vaultReserved ?? "0"),
    };
  }, Date.now(), memeAssets);
}

async function loadOwnerOrders(deployment, marketId, owner, limit, canonicalOrders = []) {
  const response = await aptosFetch(
    `${deployment.restUrl}/accounts/${owner}/transactions?limit=100`,
    { signal: AbortSignal.timeout(8_000) },
  );
  if (!response.ok) throw new Error(`Account transactions failed with ${response.status}`);
  const transactions = await response.json();
  const projectedOrders = projectOwnerOrders(transactions, deployment.moduleAddress, marketId, owner);
  const canonical = canonicalOrders
    .filter((order) => normalizeAccountAddress(order.owner) === owner);
  const canonicalIds = new Set(canonical.map((order) => String(order.orderId)));
  const unindexedOrders = projectedOrders.filter((order) => !canonicalIds.has(String(order.orderId)));
  const verificationResults = await Promise.allSettled(unindexedOrders.map(async (order) => {
    const [exists] = await viewFunction(
      deployment,
      "swap_clearinghouse",
      "maker_order_exists",
      [order.orderId],
    );
    return exists === true || exists === "true" ? order : null;
  }));
  const verifiedUnindexed = verificationResults
    .filter((result) => result.status === "fulfilled" && result.value)
    .map((result) => result.value);
  const orders = [...canonical, ...verifiedUnindexed]
    .sort((left, right) => BigInt(left.version) > BigInt(right.version) ? -1 : 1);

  const ledgerVersion = transactions.reduce((latest, transaction) => (
    BigInt(transaction.version) > BigInt(latest) ? String(transaction.version) : latest
  ), String(deployment.ledgerVersion ?? "0"));
  return { ledgerVersion, orders: orders.slice(0, limit) };
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new QuoteError("REQUEST_TOO_LARGE", "request body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new QuoteError("INVALID_JSON", "request body must be valid JSON");
  }
}

async function waitForTransactions(restUrl, hashes) {
  for (const rawHash of hashes) {
    const hash = rawHash.startsWith("0x") ? rawHash : `0x${rawHash}`;
    let confirmed = false;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const response = await aptosFetch(`${restUrl}/transactions/by_hash/${hash}`);
      if (response.ok) {
        const transaction = await response.json();
        if (transaction.type !== "pending_transaction") {
          if (!transaction.success) throw new QuoteError("FAUCET_ERROR", transaction.vm_status ?? "APT funding failed");
          confirmed = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!confirmed) throw new QuoteError("FAUCET_ERROR", "APT funding confirmation timed out");
  }
}

async function fundLocalApt(request) {
  const deployment = await loadDeploymentConfig();
  if (!deployment.configured || deployment.network !== "local" || !deployment.faucetUrl) {
    throw new QuoteError("FAUCET_UNAVAILABLE", "APT faucet is only available on the configured Localnet");
  }
  const { address } = await readJsonBody(request);
  if (typeof address !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(address)) {
    throw new QuoteError("INVALID_ADDRESS", "a valid Aptos account address is required");
  }

  const amount = String(deployment.aptFaucetAmount ?? "100000000");
  const endpoint = new URL("/mint", deployment.faucetUrl);
  endpoint.searchParams.set("amount", amount);
  endpoint.searchParams.set("address", address);
  const faucetResponse = await fetch(endpoint, { method: "POST" });
  const body = await faucetResponse.json().catch(() => ({}));
  if (!faucetResponse.ok) {
    throw new QuoteError("FAUCET_ERROR", body.message ?? "local faucet request failed");
  }
  if (!Array.isArray(body)) throw new QuoteError("FAUCET_ERROR", "local faucet returned an invalid response");
  await waitForTransactions(deployment.restUrl, body);
  return { amount, transactionHashes: body };
}

function json(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

function marketRoute(snapshot, pathname, suffix) {
  const match = pathname.match(new RegExp(`^/v1/markets/([0-9]+)/${suffix}$`));
  if (!match) return null;
  const market = snapshot.markets?.[match[1]];
  if (!market) throw new QuoteError("MARKET_NOT_FOUND", "market not found");
  return { marketId: match[1], market };
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
      });
      return response.end();
    }
    const url = new URL(request.url, `http://${request.headers.host ?? `${host}:${port}`}`);
    if (request.method === "POST" && url.pathname === "/v1/faucet/apt") {
      return json(response, 200, await fundLocalApt(request));
    }
    if (request.method !== "GET") {
      return json(response, 405, { error: { code: "METHOD_NOT_ALLOWED", message: "GET required" } });
    }
    if (url.pathname === "/health") {
      return json(response, 200, {
        status: "ok",
        projections: buildProjectionHealth({
          enabled: projectionSqlitePath != null,
          clobStore: chainProjectionStore,
          memeStore: memeProjectionStore,
        }),
      });
    }
    if (url.pathname === "/v1/config") {
      return json(response, 200, await loadDeploymentConfig());
    }
    if (url.pathname === "/v1/markets") {
      return json(response, 200, { markets: await loadMarketsForFrontend() });
    }
    if (url.pathname === "/v1/memes") {
      const service = await configuredMemeService();
      return json(response, 200, await service.list({
        offset: Number(url.searchParams.get("offset") ?? "0"),
        limit: Number(url.searchParams.get("limit") ?? "20"),
        status: url.searchParams.get("status"),
      }));
    }
    const memeTemplateMatch = url.pathname.match(/^\/v1\/memes\/templates\/([0-9]+)$/);
    if (memeTemplateMatch) {
      return json(
        response,
        200,
        await (await configuredMemeService()).template(memeTemplateMatch[1]),
      );
    }
    const memeQuoteMatch = url.pathname.match(/^\/v1\/memes\/([0-9]+)\/quote$/);
    if (memeQuoteMatch) {
      const service = await configuredMemeService();
      return json(response, 200, await service.quote(
        memeQuoteMatch[1],
        url.searchParams.get("side"),
        url.searchParams.get("amount_in"),
      ));
    }
    const memeTradesMatch = url.pathname.match(/^\/v1\/memes\/([0-9]+)\/trades$/);
    if (memeTradesMatch) {
      const service = await configuredMemeService();
      return json(response, 200, await service.trades(
        memeTradesMatch[1],
        Number(url.searchParams.get("limit") ?? "50"),
      ));
    }
    const memeCandlesMatch = url.pathname.match(/^\/v1\/memes\/([0-9]+)\/candles$/);
    if (memeCandlesMatch) {
      const service = await configuredMemeService();
      return json(response, 200, await service.candles(
        memeCandlesMatch[1],
        url.searchParams.get("interval") ?? "5m",
        Number(url.searchParams.get("limit") ?? "120"),
      ));
    }
    const memeMarketStatsMatch = url.pathname.match(/^\/v1\/memes\/([0-9]+)\/market-stats$/);
    if (memeMarketStatsMatch) {
      return json(
        response,
        200,
        await (await configuredMemeService()).marketStats(memeMarketStatsMatch[1]),
      );
    }
    const memeProgressMatch = url.pathname.match(/^\/v1\/memes\/([0-9]+)\/progress$/);
    if (memeProgressMatch) {
      const launch = await (await configuredMemeService()).getLaunch(memeProgressMatch[1]);
      return json(response, 200, {
        launchId: launch.launchId,
        statusCode: launch.statusCode,
        status: launch.status,
        marketId: launch.marketId,
        progress: launch.progress,
      });
    }
    const memeDetailMatch = url.pathname.match(/^\/v1\/memes\/([0-9]+)$/);
    if (memeDetailMatch) {
      return json(
        response,
        200,
        await (await configuredMemeService()).getLaunch(memeDetailMatch[1]),
      );
    }
    if (url.pathname === "/v1/factory/next-ids") {
      const deployment = await loadDeploymentConfig();
      if (!deployment.configured) throw new QuoteError("NOT_CONFIGURED", "deployment is not configured");
      const [[tokenId], [marketId]] = await Promise.all([
        viewFunction(deployment, "token_factory", "token_count"),
        viewFunction(deployment, "swap_market_registry", "market_count"),
      ]);
      return json(response, 200, { tokenId: String(tokenId), marketId: String(marketId) });
    }
    if (url.pathname === "/v1/vault/balance") {
      const owner = normalizeAccountAddress(url.searchParams.get("owner"));
      const asset = normalizeAccountAddress(url.searchParams.get("asset"));
      if (!owner || !asset) throw new QuoteError("INVALID_ADDRESS", "owner and asset must be valid Aptos addresses");
      const deployment = await loadDeploymentConfig();
      if (!deployment.configured) throw new QuoteError("NOT_CONFIGURED", "deployment is not configured");
      const [[available], [reserved]] = await Promise.all([
        viewFunction(deployment, "swap_vault", "available_balance", [owner, asset]),
        viewFunction(deployment, "swap_vault", "reserved_balance", [owner, asset]),
      ]);
      return json(response, 200, {
        owner,
        asset,
        available: String(available ?? "0"),
        reserved: String(reserved ?? "0"),
      });
    }
    if (url.pathname === "/v1/wallet/balances") {
      const owner = normalizeAccountAddress(url.searchParams.get("owner"));
      if (!owner) throw new QuoteError("INVALID_ADDRESS", "owner must be a valid Aptos account address");
      return json(response, 200, await loadWalletPortfolio(owner));
    }
    if (frontendFiles.has(url.pathname)) {
      const [path, contentType] = frontendFiles.get(url.pathname);
      response.writeHead(200, {
        "content-type": contentType,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      return response.end(await readFile(path));
    }
    if (/^\/chunks\/[a-zA-Z0-9._-]+\.js$/.test(url.pathname)) {
      response.writeHead(200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      return response.end(await readFile(`${frontendDist}${url.pathname.slice(1)}`));
    }
    const directOrdersMatch = url.pathname.match(/^\/v1\/markets\/([0-9]+)\/orders$/);
    if (directOrdersMatch) {
      const limit = Number(url.searchParams.get("limit") ?? "100");
      const owner = normalizeAccountAddress(url.searchParams.get("owner"));
      if (!owner) throw new QuoteError("INVALID_OWNER", "owner must be a valid Aptos account address");
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        throw new QuoteError("INVALID_LIMIT", "limit must be an integer between 1 and 200");
      }
      const deployment = await loadDeploymentConfig();
      if (deployment.configured && deployment.restUrl && deployment.moduleAddress) {
        const snapshot = await loadMarketSnapshot();
        if (!snapshot.markets?.[directOrdersMatch[1]]) {
          throw new QuoteError("MARKET_NOT_FOUND", "market not found");
        }
        const result = await loadOwnerOrders(
          deployment,
          directOrdersMatch[1],
          owner,
          limit,
          snapshot.orders?.[directOrdersMatch[1]] ?? [],
        );
        return json(response, 200, {
          ledgerVersion: BigInt(result.ledgerVersion) > BigInt(snapshot.ledgerVersion)
            ? result.ledgerVersion
            : String(snapshot.ledgerVersion),
          marketId: directOrdersMatch[1],
          owner,
          orders: result.orders,
        });
      }
    }
    const snapshot = await loadMarketSnapshot();
    if (url.pathname === "/v1/dashboard") {
      const window = url.searchParams.get("window") ?? "24h";
      if (!isDashboardWindow(window)) {
        throw new QuoteError("INVALID_WINDOW", "window must be one of 24h, 7d, or all");
      }
      return json(response, 200, buildDashboard(
        snapshot,
        await loadMarketsForFrontend(),
        window,
      ));
    }
    const statusRoute = marketRoute(snapshot, url.pathname, "status");
    if (statusRoute) {
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        marketId: statusRoute.marketId,
        enabled: await loadMarketStatus(statusRoute.marketId),
      });
    }
    const depthRoute = marketRoute(snapshot, url.pathname, "depth");
    if (depthRoute) {
      const limit = Number(url.searchParams.get("limit") ?? "20");
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        ...buildDepth(depthRoute.market, limit),
      });
    }
    const tradesRoute = marketRoute(snapshot, url.pathname, "trades");
    if (tradesRoute) {
      const limit = Number(url.searchParams.get("limit") ?? "20");
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new QuoteError("INVALID_LIMIT", "limit must be an integer between 1 and 100");
      }
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        marketId: tradesRoute.marketId,
        trades: (snapshot.trades?.[tradesRoute.marketId] ?? []).slice(0, limit),
      });
    }
    const ordersRoute = marketRoute(snapshot, url.pathname, "orders");
    if (ordersRoute) {
      const limit = Number(url.searchParams.get("limit") ?? "100");
      const owner = normalizeAccountAddress(url.searchParams.get("owner"));
      if (!owner) {
        throw new QuoteError("INVALID_OWNER", "owner must be a valid Aptos account address");
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        throw new QuoteError("INVALID_LIMIT", "limit must be an integer between 1 and 200");
      }
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        marketId: ordersRoute.marketId,
        owner,
        orders: (snapshot.orders?.[ordersRoute.marketId] ?? [])
          .filter((order) => normalizeAccountAddress(order.owner) === owner)
          .slice(0, limit),
      });
    }
    const candlesRoute = marketRoute(snapshot, url.pathname, "candles");
    if (candlesRoute) {
      const interval = url.searchParams.get("interval") ?? "5m";
      const limit = Number(url.searchParams.get("limit") ?? "120");
      if (!Object.hasOwn(CANDLE_INTERVALS, interval)) {
        throw new QuoteError("INVALID_INTERVAL", "interval must be one of 1m, 5m, 10m, 30m, 1h, or 1d");
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        throw new QuoteError("INVALID_LIMIT", "limit must be an integer between 1 and 500");
      }
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        marketId: candlesRoute.marketId,
        interval,
        candles: buildCandles(snapshot.trades?.[candlesRoute.marketId] ?? [], interval, limit),
      });
    }
    const exactOutRoute = marketRoute(snapshot, url.pathname, "quote/exact-out");
    if (exactOutRoute) {
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        ...quoteExactOut(exactOutRoute.market, {
          side: url.searchParams.get("side"),
          amountOut: url.searchParams.get("amount_out"),
          maxAmountIn: url.searchParams.get("max_amount_in"),
          limitPrice: url.searchParams.get("limit_price"),
        }),
      });
    }
    const quoteRoute = marketRoute(snapshot, url.pathname, "quote");
    if (quoteRoute) {
      return json(response, 200, {
        ledgerVersion: String(snapshot.ledgerVersion),
        ...quoteExactIn(quoteRoute.market, {
          side: url.searchParams.get("side"),
          amountIn: url.searchParams.get("amount_in"),
          limitPrice: url.searchParams.get("limit_price"),
        }),
      });
    }
    return json(response, 404, { error: { code: "NOT_FOUND", message: "route not found" } });
  } catch (error) {
    if (error instanceof MemeReadError) {
      const status = error.code === "MEME_NOT_FOUND"
        || error.code === "MEME_TEMPLATE_NOT_FOUND"
        ? 404
        : 400;
      return json(response, status, { error: { code: error.code, message: error.message } });
    }
    if (error instanceof QuoteError) {
      const status = error.code === "MARKET_NOT_FOUND"
        ? 404
        : error.code === "FAUCET_UNAVAILABLE" ? 403 : error.code === "FAUCET_ERROR" ? 502 : 400;
      return json(response, status, { error: { code: error.code, message: error.message } });
    }
    if (isUpstreamTimeout(error)) {
      return json(response, 503, {
        error: { code: "UPSTREAM_TIMEOUT", message: "Aptos RPC request timed out; retry shortly" },
      });
    }
    process.stderr.write(`${error?.stack ?? error}\n`);
    return json(response, 500, { error: { code: "INTERNAL", message: "internal server error" } });
  }
});

server.listen(port, host, () => {
  process.stdout.write(`aptos-clob-swap API listening on http://${host}:${port}\n`);
});

function shutdown(signal) {
  process.stdout.write(`Received ${signal}; stopping aptos-clob-swap API\n`);
  server.close(() => {
    chainProjectionStore?.close();
    memeProjectionStore?.close();
    process.exit(0);
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
