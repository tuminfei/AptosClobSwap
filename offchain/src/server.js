import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildDepth, quoteExactIn, quoteExactOut, QuoteError } from "./quote.js";
import { ChainProjection } from "./chain-projection.js";
import { buildCandles, CANDLE_INTERVALS } from "./candles.js";

const defaultSnapshot = fileURLToPath(new URL("../data/orderbook.example.json", import.meta.url));
const frontendFiles = new Map([
  ["/", [fileURLToPath(new URL("../../frontend/index.html", import.meta.url)), "text/html; charset=utf-8"]],
  ["/styles.css", [fileURLToPath(new URL("../../frontend/styles.css", import.meta.url)), "text/css; charset=utf-8"]],
  ["/app.js", [fileURLToPath(new URL("../../frontend/dist/app.js", import.meta.url)), "text/javascript; charset=utf-8"]],
]);
const snapshotPath = process.env.ORDERBOOK_SNAPSHOT ?? defaultSnapshot;
const deploymentConfigPath = process.env.DEPLOYMENT_CONFIG;
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? "3000");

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

async function loadMarketSnapshot() {
  const deployment = await loadDeploymentConfig();
  if (
    deployment.configured
    && deployment.network === "local"
    && deployment.restUrl
    && deployment.moduleAddress
  ) {
    const projectionKey = [
      deployment.moduleAddress,
      deployment.ledgerVersion ?? "recent",
      deployment.market?.engineAddress ?? "all-markets",
    ].join(":");
    if (!chainProjection || projectionKey !== chainProjectionKey) {
      chainProjection = new ChainProjection(deployment);
      chainProjectionKey = projectionKey;
    }
    const live = await chainProjection.snapshot();
    return {
      ledgerVersion: live.ledgerVersion,
      markets: { [live.market.marketId]: live.market },
      trades: { [live.market.marketId]: live.trades },
    };
  }
  return loadSnapshot();
}

async function loadMarketStatus(marketId) {
  const deployment = await loadDeploymentConfig();
  if (deployment.configured && deployment.restUrl && deployment.moduleAddress) {
    const response = await fetch(`${deployment.restUrl}/view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        function: `${deployment.moduleAddress}::swap_market_registry::market_enabled`,
        type_arguments: [],
        arguments: [marketId],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Market status view failed with ${response.status}`);
    const result = await response.json();
    return Boolean(result[0]);
  }
  return true;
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
      const response = await fetch(`${restUrl}/transactions/by_hash/${hash}`);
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
      return json(response, 200, { status: "ok" });
    }
    if (url.pathname === "/v1/config") {
      return json(response, 200, await loadDeploymentConfig());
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
    const snapshot = await loadMarketSnapshot();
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
    if (error instanceof QuoteError) {
      const status = error.code === "MARKET_NOT_FOUND"
        ? 404
        : error.code === "FAUCET_UNAVAILABLE" ? 403 : error.code === "FAUCET_ERROR" ? 502 : 400;
      return json(response, status, { error: { code: error.code, message: error.message } });
    }
    process.stderr.write(`${error?.stack ?? error}\n`);
    return json(response, 500, { error: { code: "INTERNAL", message: "internal server error" } });
  }
});

server.listen(port, host, () => {
  process.stdout.write(`aptos-clob-swap API listening on http://${host}:${port}\n`);
});
