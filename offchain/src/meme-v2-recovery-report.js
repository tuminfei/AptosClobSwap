function normalizeAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

async function json(fetchImpl, url, init) {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} from ${url}`);
  }
  return response.json();
}

async function view(fetchImpl, endpoint, functionId, args = [], headers = {}) {
  return json(fetchImpl, `${endpoint}/view`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      function: functionId,
      type_arguments: [],
      arguments: args,
    }),
  });
}

function check(name, actual, expected, skipped = false) {
  return {
    name,
    actual,
    expected,
    skipped,
    pass: skipped || actual === expected,
  };
}

function ledgerLag(chainLedger, projectionLedger) {
  const chain = BigInt(chainLedger);
  const projection = BigInt(projectionLedger);
  return chain > projection ? chain - projection : 0n;
}

export async function fetchMemeV2RecoveryReport(options, fetchImpl = fetch) {
  const endpoint = options.endpoint.replace(/\/$/, "");
  const appBaseUrl = options.appBaseUrl.replace(/\/$/, "");
  const moduleAddress = normalizeAddress(options.moduleAddress);
  const maxLedgerLag = BigInt(options.maxLedgerLag ?? "100000");
  const rpcHeaders = options.apiKey
    ? { authorization: `Bearer ${options.apiKey}` }
    : {};

  const [ledger, health, appConfig] = await Promise.all([
    json(fetchImpl, endpoint, { headers: rpcHeaders }),
    json(fetchImpl, `${appBaseUrl}/health`),
    json(fetchImpl, `${appBaseUrl}/v1/config`),
  ]);
  const chainLedgerVersion = String(ledger.ledger_version);
  const chainId = Number(ledger.chain_id);
  const [
    creationResult,
    controllerResult,
    launchCountResult,
    marketCountResult,
  ] = await Promise.all([
    view(
      fetchImpl,
      endpoint,
      `${moduleAddress}::meme_config::creation_enabled`,
      [],
      rpcHeaders,
    ),
    view(
      fetchImpl,
      endpoint,
      `${moduleAddress}::meme_config::controller_address`,
      [],
      rpcHeaders,
    ),
    view(
      fetchImpl,
      endpoint,
      `${moduleAddress}::meme_registry::launch_count`,
      [],
      rpcHeaders,
    ),
    view(
      fetchImpl,
      endpoint,
      `${moduleAddress}::swap_market_registry::market_count`,
      [],
      rpcHeaders,
    ),
  ]);
  const controllerAddress = normalizeAddress(controllerResult[0]);
  const authorizedResult = await view(
    fetchImpl,
    endpoint,
    `${moduleAddress}::meme_market_adapter::is_integrator_authorized`,
    [controllerAddress],
    rpcHeaders,
  );
  const creationEnabled =
    creationResult[0] === true || creationResult[0] === "true";
  const adapterAuthorized =
    authorizedResult[0] === true || authorizedResult[0] === "true";
  const launchCount = String(launchCountResult[0]);
  const marketCount = String(marketCountResult[0]);

  const [appMemes, appMarkets] = await Promise.all([
    json(fetchImpl, `${appBaseUrl}/v1/memes?offset=0&limit=1`),
    json(fetchImpl, `${appBaseUrl}/v1/markets`),
  ]);
  let marketProjectionLedger = null;
  let memeProjectionLedger = null;
  if (BigInt(marketCount) > 0n) {
    const dashboard = await json(
      fetchImpl,
      `${appBaseUrl}/v1/dashboard?window=all`,
    );
    marketProjectionLedger = String(dashboard.ledgerVersion);
  }
  if (BigInt(launchCount) > 0n) {
    const trades = await json(
      fetchImpl,
      `${appBaseUrl}/v1/memes/0/trades?limit=1`,
    );
    memeProjectionLedger = String(trades.ledgerVersion);
  }

  const checks = [
    check("backend health", health.status, "ok"),
    check(
      "application module address",
      normalizeAddress(appConfig.moduleAddress),
      moduleAddress,
    ),
    check("application chain ID", Number(appConfig.chainId), chainId),
    check("launch count", String(appMemes.launchCount), launchCount),
    check("market count", String(appMarkets.markets?.length ?? 0), marketCount),
  ];
  if (options.expectedCreationEnabled != null) {
    checks.push(check(
      "creation switch",
      creationEnabled,
      Boolean(options.expectedCreationEnabled),
    ));
  }
  if (options.expectedAdapterAuthorized != null) {
    checks.push(check(
      "adapter authorization",
      adapterAuthorized,
      Boolean(options.expectedAdapterAuthorized),
    ));
  }

  const marketLag = marketProjectionLedger == null
    ? null
    : ledgerLag(chainLedgerVersion, marketProjectionLedger);
  const memeLag = memeProjectionLedger == null
    ? null
    : ledgerLag(chainLedgerVersion, memeProjectionLedger);
  checks.push(
    check(
      "CLOB projection ledger lag",
      marketLag?.toString() ?? null,
      `<=${maxLedgerLag}`,
      marketLag == null,
    ),
    check(
      "Meme projection ledger lag",
      memeLag?.toString() ?? null,
      `<=${maxLedgerLag}`,
      memeLag == null,
    ),
  );
  for (const item of checks.slice(-2)) {
    if (!item.skipped) {
      item.pass = BigInt(item.actual) <= maxLedgerLag;
    }
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    endpoint,
    appBaseUrl,
    chainId,
    chainLedgerVersion,
    moduleAddress,
    controllerAddress,
    creationEnabled,
    adapterAuthorized,
    launchCount,
    marketCount,
    marketProjectionLedger,
    memeProjectionLedger,
    maxLedgerLag: maxLedgerLag.toString(),
    checks,
    compatible: checks.every((item) => item.pass),
  };
}

export function formatMemeV2RecoveryReport(report) {
  const lines = [
    "Meme V2 recovery reconciliation",
    `Chain ID: ${report.chainId}`,
    `Chain ledger: ${report.chainLedgerVersion}`,
    `Package: ${report.moduleAddress}`,
    `Controller: ${report.controllerAddress}`,
    `Creation enabled: ${report.creationEnabled}`,
    `Adapter authorized: ${report.adapterAuthorized}`,
  ];
  for (const item of report.checks) {
    lines.push(
      `${item.skipped ? "SKIP" : item.pass ? "PASS" : "FAIL"} ${item.name}: `
      + `${item.actual} (expected ${item.expected})`,
    );
  }
  lines.push(`Result: ${report.compatible ? "READY" : "BLOCKED"}`);
  return lines.join("\n");
}
