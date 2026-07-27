const U64_PATTERN = /^(0|[1-9][0-9]*)$/;

function integer(env, name, fallback, minimum = 0) {
  const raw = env[name] ?? String(fallback);
  if (!U64_PATTERN.test(raw)) throw new Error(`${name} must be an unsigned integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`${name} is out of range`);
  return value;
}

function bigint(env, name, fallback, minimum = 0n) {
  const raw = env[name] ?? String(fallback);
  if (!U64_PATTERN.test(raw)) throw new Error(`${name} must be an unsigned integer`);
  const value = BigInt(raw);
  if (value < minimum || value > (1n << 64n) - 1n) throw new Error(`${name} is out of u64 range`);
  return value;
}

function probability(env, name, fallback) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${name} must be between 0 and 1`);
  return value;
}

function boolean(env, name, fallback) {
  const raw = env[name] ?? String(fallback);
  if (raw !== "true" && raw !== "false") throw new Error(`${name} must be true or false`);
  return raw === "true";
}

export function loadBotConfig(env = process.env) {
  const mode = env.BOT_MODE ?? "dry-run";
  if (mode !== "dry-run" && mode !== "live") throw new Error("BOT_MODE must be dry-run or live");
  const network = env.BOT_NETWORK ?? "devnet";
  if (network !== "devnet" && network !== "local") {
    throw new Error("BOT_NETWORK must be devnet or local");
  }
  const orderIntervalFallback = env.BOT_INTERVAL_MS ?? "2000";
  const config = {
    mode,
    network,
    chainId: integer(env, "BOT_CHAIN_ID", 0),
    restUrl: (env.BOT_REST_URL ?? "https://api.devnet.aptoslabs.com/v1").replace(/\/$/, ""),
    quoteApi: (env.BOT_QUOTE_API ?? "http://127.0.0.1:3000").replace(/\/$/, ""),
    moduleAddress: env.BOT_MODULE_ADDRESS ?? "0xcafe",
    marketId: bigint(env, "BOT_MARKET_ID", 0),
    anchorPrice: bigint(env, "BOT_ANCHOR_PRICE", 200, 1n),
    priceScale: bigint(env, "BOT_PRICE_SCALE", 100, 1n),
    tickSize: bigint(env, "BOT_TICK_SIZE", 1, 1n),
    lotSize: bigint(env, "BOT_LOT_SIZE", 1, 1n),
    orderSize: bigint(env, "BOT_ORDER_SIZE", 100, 1n),
    tradeSize: bigint(env, "BOT_TRADE_SIZE", 10, 1n),
    feeBps: bigint(env, "BOT_FEE_BPS", 1_000),
    spreadBps: bigint(env, "BOT_SPREAD_BPS", 100, 1n),
    maxPriceDeviationBps: bigint(env, "BOT_MAX_PRICE_DEVIATION_BPS", 2_000, 1n),
    levels: integer(env, "BOT_LEVELS", 2, 1),
    maxMatchLimit: integer(env, "BOT_MAX_MATCH_LIMIT", 20, 1),
    orderIntervalMs: integer(env, "BOT_ORDER_INTERVAL_MS", orderIntervalFallback, 1_000),
    batchOrderCount: integer(env, "BOT_BATCH_ORDER_COUNT", 50, 2),
    orderTransactionSize: integer(env, "BOT_ORDER_TX_BATCH_SIZE", 10, 1),
    maxGasAmount: integer(env, "BOT_MAX_GAS_AMOUNT", 200_000, 1),
    simulationTimeoutMs: integer(env, "BOT_SIMULATION_TIMEOUT_MS", 2_000, 100),
    maxCycles: integer(env, "BOT_MAX_CYCLES", 1),
    tradeProbability: probability(env, "BOT_TRADE_PROBABILITY", 0.35),
    seed: integer(env, "BOT_SEED", 637, 1),
    clobEnabled: boolean(env, "BOT_CLOB_ENABLED", true),
    cleanupOnExit: boolean(env, "BOT_CLEANUP_ON_EXIT", true),
    stateFile: env.BOT_STATE_FILE ?? ".bot-state.json",
    makerPrivateKey: env.BOT_MAKER_PRIVATE_KEY ?? null,
    takerPrivateKey: env.BOT_TAKER_PRIVATE_KEY ?? null,
  };
  const orderLots = Number(config.orderSize / config.lotSize);
  const tradeLots = Number(config.tradeSize / config.lotSize);
  config.minOrderLots = integer(env, "BOT_MIN_ORDER_LOTS", Math.max(1, Math.floor(orderLots / 2)), 1);
  config.maxOrderLots = integer(env, "BOT_MAX_ORDER_LOTS", Math.max(1, orderLots * 2), 1);
  config.minTradeLots = integer(env, "BOT_MIN_TRADE_LOTS", Math.max(1, Math.floor(tradeLots / 2)), 1);
  config.maxTradeLots = integer(env, "BOT_MAX_TRADE_LOTS", Math.max(1, tradeLots * 2), 1);
  config.priceVolatilityTicks = integer(env, "BOT_PRICE_VOLATILITY_TICKS", 2);
  config.priceMeanReversionBps = bigint(env, "BOT_PRICE_MEAN_REVERSION_BPS", 1_500);
  config.maxCycleMoveBps = bigint(env, "BOT_MAX_CYCLE_MOVE_BPS", 250, 1n);
  config.minSpreadBps = bigint(env, "BOT_MIN_SPREAD_BPS", config.spreadBps / 2n || 1n, 1n);
  config.maxSpreadBps = bigint(env, "BOT_MAX_SPREAD_BPS", config.spreadBps * 2n, 1n);
  config.levelJitterTicks = integer(env, "BOT_LEVEL_JITTER_TICKS", 2);
  config.meme = {
    enabled: boolean(env, "BOT_MEME_ENABLED", false),
    templateId: bigint(env, "BOT_MEME_TEMPLATE_ID", 0),
    intervalMs: integer(env, "BOT_MEME_INTERVAL_MS", 3_000, 1_000),
    maxCycles: integer(env, "BOT_MEME_MAX_CYCLES", config.maxCycles),
    maxLaunches: integer(env, "BOT_MEME_MAX_LAUNCHES", 0),
    buyProbability: probability(env, "BOT_MEME_BUY_PROBABILITY", 0.75),
    minBuyOctas: bigint(env, "BOT_MEME_MIN_BUY_OCTAS", 50_000, 1n),
    maxBuyOctas: bigint(env, "BOT_MEME_MAX_BUY_OCTAS", 150_000, 1n),
    minSellBps: integer(env, "BOT_MEME_MIN_SELL_BPS", 1_000, 1),
    maxSellBps: integer(env, "BOT_MEME_MAX_SELL_BPS", 3_500, 1),
    slippageBps: integer(env, "BOT_MEME_SLIPPAGE_BPS", 500),
    deadlineSecs: integer(env, "BOT_MEME_DEADLINE_SECS", 600, 30),
    rotateOnGraduation: boolean(env, "BOT_MEME_ROTATE_ON_GRADUATION", true),
    autoGraduate: boolean(env, "BOT_MEME_AUTO_GRADUATE", true),
    stateFile: env.BOT_MEME_STATE_FILE ?? ".meme-bot-state.json",
    namePrefix: (env.BOT_MEME_NAME_PREFIX ?? "Test Meme").trim(),
    symbolPrefix: (env.BOT_MEME_SYMBOL_PREFIX ?? "TME").trim().toUpperCase(),
    iconUri: env.BOT_MEME_ICON_URI ?? "",
    projectUri: env.BOT_MEME_PROJECT_URI ?? "",
    seed: integer(env, "BOT_MEME_SEED", config.seed + 1, 1),
  };
  if (config.orderSize % config.lotSize !== 0n || config.tradeSize % config.lotSize !== 0n) {
    throw new Error("BOT_ORDER_SIZE and BOT_TRADE_SIZE must be lot-aligned");
  }
  if (config.feeBps > 10_000n) throw new Error("BOT_FEE_BPS must be at most 10000");
  if (config.levels > 10) throw new Error("BOT_LEVELS must be at most 10");
  if (config.batchOrderCount > 100) throw new Error("BOT_BATCH_ORDER_COUNT must be at most 100");
  if (config.orderTransactionSize > 100) throw new Error("BOT_ORDER_TX_BATCH_SIZE must be at most 100");
  if (config.simulationTimeoutMs > 30_000) throw new Error("BOT_SIMULATION_TIMEOUT_MS must be at most 30000");
  if (config.maxPriceDeviationBps > 10_000n) {
    throw new Error("BOT_MAX_PRICE_DEVIATION_BPS must be at most 10000");
  }
  if (config.minOrderLots > config.maxOrderLots || config.minTradeLots > config.maxTradeLots) {
    throw new Error("Bot minimum lot counts must not exceed maximum lot counts");
  }
  if (config.minSpreadBps > config.maxSpreadBps || config.maxSpreadBps > 10_000n) {
    throw new Error("BOT spread range is invalid");
  }
  if (config.priceMeanReversionBps > 10_000n || config.maxCycleMoveBps > 10_000n) {
    throw new Error("BOT price movement controls must be at most 10000 bps");
  }
  if (!config.clobEnabled && !config.meme.enabled) {
    throw new Error("At least one of BOT_CLOB_ENABLED or BOT_MEME_ENABLED must be true");
  }
  if (config.meme.minBuyOctas > config.meme.maxBuyOctas) {
    throw new Error("BOT_MEME_MIN_BUY_OCTAS must not exceed BOT_MEME_MAX_BUY_OCTAS");
  }
  if (
    config.meme.minSellBps > config.meme.maxSellBps
    || config.meme.maxSellBps > 10_000
  ) {
    throw new Error("Meme Bot sell BPS range is invalid");
  }
  if (config.meme.slippageBps >= 10_000) {
    throw new Error("BOT_MEME_SLIPPAGE_BPS must be below 10000");
  }
  if (!config.meme.namePrefix) throw new Error("BOT_MEME_NAME_PREFIX must not be empty");
  if (!/^[A-Z0-9]{1,8}$/.test(config.meme.symbolPrefix)) {
    throw new Error("BOT_MEME_SYMBOL_PREFIX must contain 1-8 uppercase letters or digits");
  }
  if (config.meme.enabled && mode !== "live") {
    throw new Error("BOT_MEME_ENABLED=true requires BOT_MODE=live");
  }
  if (mode === "live") {
    const confirmation = network === "local" ? "LOCAL_ONLY" : "DEVNET_ONLY";
    if (env.BOT_CONFIRM_LIVE !== confirmation) {
      throw new Error(`Live ${network} mode requires BOT_CONFIRM_LIVE=${confirmation}`);
    }
    if (config.chainId === 0) {
      throw new Error(`Live ${network} mode requires BOT_CHAIN_ID from deployment.json`);
    }
    if (!/^0x[0-9a-fA-F]+$/.test(config.moduleAddress)) {
      throw new Error("Live mode requires BOT_MODULE_ADDRESS");
    }
    if (!config.makerPrivateKey || !config.takerPrivateKey) {
      throw new Error("Live mode requires separate maker and taker private keys");
    }
    if (config.makerPrivateKey === config.takerPrivateKey) {
      throw new Error("Maker and taker private keys must differ");
    }
  }
  return config;
}
