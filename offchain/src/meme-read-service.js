import { buildMemeCandles, buildMemeMarketStats } from "./meme-market.js";

export const MEME_STATUS = Object.freeze({
  "0": "created",
  "1": "curve_active",
  "2": "buy_paused",
  "3": "graduating",
  "4": "clob_active",
  "5": "cancelled",
  "6": "emergency_paused",
});

export class MemeReadError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "MemeReadError";
    this.code = code;
  }
}

export function moveOptionValue(result) {
  const value = Array.isArray(result) ? result[0] : result;
  if (value == null) return null;
  if (typeof value === "object" && Array.isArray(value.vec)) {
    return value.vec.length === 0 ? null : String(value.vec[0]);
  }
  return String(value);
}

export function graduationProgress(realAptReserve, threshold, statusCode) {
  const reserve = BigInt(realAptReserve);
  const target = BigInt(threshold);
  const completed = String(statusCode) === "4";
  const progressBps = completed
    ? 10_000n
    : target === 0n ? 0n : (reserve * 10_000n / target > 10_000n
      ? 10_000n
      : reserve * 10_000n / target);
  return {
    realAptReserve: reserve.toString(),
    graduationAptThreshold: target.toString(),
    remainingApt: (reserve >= target ? 0n : target - reserve).toString(),
    progressBps: progressBps.toString(),
    graduated: completed,
  };
}

function parseLaunch(launchId, identity, curve, marketResult, metadata, graduation) {
  const [
    version,
    templateId,
    launchAddress,
    creator,
    metadataAddress,
    statusCode,
    buyPauseReason,
    createdAtSecs,
  ] = identity;
  const [
    fixedSupply,
    curveTokenReserve,
    realAptReserve,
    virtualAptReserve,
    graduationAptThreshold,
    curveFeeBps,
    creatorFeeShareBps,
    protocolFeeBalance,
    creatorFeeBalance,
  ] = curve;
  const normalizedStatus = String(statusCode);
  const marketId = moveOptionValue(marketResult);
  const result = {
    launchId: String(launchId),
    version: String(version),
    templateId: String(templateId),
    launchAddress,
    creator,
    metadataAddress,
    name: metadata.name,
    symbol: metadata.symbol,
    iconUri: metadata.iconUri ?? "",
    projectUri: metadata.projectUri ?? "",
    decimals: Number(metadata.decimals),
    statusCode: normalizedStatus,
    status: MEME_STATUS[normalizedStatus] ?? "unknown",
    buyPauseReason: String(buyPauseReason),
    createdAtSecs: String(createdAtSecs),
    fixedSupply: String(fixedSupply),
    curveTokenReserve: String(curveTokenReserve),
    realAptReserve: String(realAptReserve),
    virtualAptReserve: String(virtualAptReserve),
    graduationAptThreshold: String(graduationAptThreshold),
    curveFeeBps: String(curveFeeBps),
    creatorFeeShareBps: String(creatorFeeShareBps),
    protocolFeeBalance: String(protocolFeeBalance),
    creatorFeeBalance: String(creatorFeeBalance),
    marketId,
    progress: graduationProgress(realAptReserve, graduationAptThreshold, normalizedStatus),
  };
  if (graduation) {
    const [
      graduationMarketId,
      anchorPrice,
      aptLiquidity,
      tokenLiquidity,
      initialOrderCount,
      liquidityLocked,
    ] = graduation;
    result.graduation = {
      marketId: String(graduationMarketId),
      anchorPrice: String(anchorPrice),
      aptLiquidity: String(aptLiquidity),
      tokenLiquidity: String(tokenLiquidity),
      initialOrderCount: String(initialOrderCount),
      liquidityLocked: liquidityLocked === true || liquidityLocked === "true",
    };
  } else {
    result.graduation = null;
  }
  return result;
}

function requireU64(value, field) {
  const stringValue = String(value ?? "");
  if (!/^(0|[1-9][0-9]*)$/.test(stringValue) || BigInt(stringValue) > 18_446_744_073_709_551_615n) {
    throw new MemeReadError("INVALID_ARGUMENT", `${field} must be a u64 decimal string`);
  }
  return stringValue;
}

export class MemeReadService {
  constructor({ view, loadMetadata, projection = null, cacheTtlMs = 2_000 }) {
    this.view = view;
    this.loadMetadata = loadMetadata;
    this.projection = projection;
    this.cacheTtlMs = cacheTtlMs;
    this.launchCountCache = null;
    this.launchCache = new Map();
  }

  async launchCount() {
    const now = Date.now();
    if (this.launchCountCache?.expiresAt > now) return this.launchCountCache.promise;
    const promise = this.view("meme_registry", "launch_count")
      .then(([count]) => String(count));
    this.launchCountCache = { expiresAt: now + this.cacheTtlMs, promise };
    try {
      return await promise;
    } catch (error) {
      if (this.launchCountCache?.promise === promise) this.launchCountCache = null;
      throw error;
    }
  }

  async template(templateId) {
    const id = requireU64(templateId, "template_id");
    let launchValues;
    let graduationValues;
    try {
      [launchValues, graduationValues] = await Promise.all([
        this.view("meme_config", "template_info", [id]),
        this.view("meme_config", "graduation_template_info", [id]),
      ]);
    } catch (error) {
      throw new MemeReadError(
        "MEME_TEMPLATE_NOT_FOUND",
        "meme economic template is unavailable",
        { cause: error },
      );
    }
    const [
      enabled,
      fixedSupply,
      decimals,
      virtualAptReserve,
      graduationAptThreshold,
      curveFeeBps,
      creatorFeeShareBps,
    ] = launchValues;
    const [
      priceScale,
      sizeScale,
      tickSize,
      lotSize,
      takerFeeBps,
      liquidityBps,
      orderStepBps,
      orderCountPerSide,
    ] = graduationValues;
    return {
      templateId: id,
      enabled: enabled === true || enabled === "true",
      fixedSupply: String(fixedSupply),
      decimals: Number(decimals),
      virtualAptReserve: String(virtualAptReserve),
      graduationAptThreshold: String(graduationAptThreshold),
      curveFeeBps: String(curveFeeBps),
      creatorFeeShareBps: String(creatorFeeShareBps),
      graduation: {
        priceScale: String(priceScale),
        sizeScale: String(sizeScale),
        tickSize: String(tickSize),
        lotSize: String(lotSize),
        takerFeeBps: String(takerFeeBps),
        liquidityBps: String(liquidityBps),
        orderStepBps: String(orderStepBps),
        orderCountPerSide: String(orderCountPerSide),
      },
    };
  }

  async assertLaunchExists(launchId) {
    const id = requireU64(launchId, "launch_id");
    const count = BigInt(await this.launchCount());
    if (BigInt(id) >= count) {
      throw new MemeReadError("MEME_NOT_FOUND", "meme launch not found");
    }
    return id;
  }

  async getLaunch(launchId) {
    const id = await this.assertLaunchExists(launchId);
    return this.loadLaunch(id);
  }

  async loadLaunch(id) {
    const now = Date.now();
    const cached = this.launchCache.get(id);
    if (cached?.expiresAt > now) return cached.promise;
    const promise = this.loadLaunchFresh(id);
    this.launchCache.set(id, { expiresAt: now + this.cacheTtlMs, promise });
    try {
      return await promise;
    } catch (error) {
      if (this.launchCache.get(id)?.promise === promise) this.launchCache.delete(id);
      throw error;
    }
  }

  async loadLaunchFresh(id) {
    const [identity, curve, marketResult] = await Promise.all([
      this.view("meme_launchpad", "launch_identity_info", [id]),
      this.view("meme_launchpad", "launch_curve_info", [id]),
      this.view("meme_launchpad", "market_id", [id]),
    ]);
    const metadataAddress = identity[4];
    const metadata = await this.loadMetadata(metadataAddress);
    const marketId = moveOptionValue(marketResult);
    const graduation = marketId == null
      ? null
      : await this.view("meme_launchpad", "graduation_info", [id]);
    return parseLaunch(id, identity, curve, marketResult, metadata, graduation);
  }

  async list({ offset = 0, limit = 20, status = null } = {}) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new MemeReadError("INVALID_ARGUMENT", "offset must be a non-negative integer");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new MemeReadError("INVALID_ARGUMENT", "limit must be an integer between 1 and 100");
    }
    if (status && !Object.values(MEME_STATUS).includes(status)) {
      throw new MemeReadError("INVALID_ARGUMENT", "status is not a recognized Meme lifecycle state");
    }

    const count = BigInt(await this.launchCount());
    const endExclusive = count > BigInt(offset) ? count - BigInt(offset) : 0n;
    const startInclusive = endExclusive > BigInt(limit) ? endExclusive - BigInt(limit) : 0n;
    const ids = [];
    for (let id = endExclusive; id > startInclusive; id -= 1n) ids.push((id - 1n).toString());
    const launches = await Promise.all(ids.map((id) => this.loadLaunch(id)));
    return {
      launchCount: count.toString(),
      offset,
      limit,
      launches: status ? launches.filter((launch) => launch.status === status) : launches,
    };
  }

  async quote(launchId, side, amountIn) {
    const id = await this.assertLaunchExists(launchId);
    if (side !== "buy" && side !== "sell") {
      throw new MemeReadError("INVALID_ARGUMENT", "side must be buy or sell");
    }
    const input = requireU64(amountIn, "amount_in");
    if (input === "0") throw new MemeReadError("INVALID_ARGUMENT", "amount_in must be greater than zero");
    let values;
    try {
      values = await this.view(
        "meme_launchpad",
        side === "buy" ? "quote_buy" : "quote_sell",
        [id, input],
      );
    } catch (error) {
      throw new MemeReadError(
        "MEME_QUOTE_UNAVAILABLE",
        `on-chain ${side} quote is unavailable for the current launch state`,
        { cause: error },
      );
    }
    const [amountOut, grossOrNetAmount, totalFee, protocolFee, creatorFee] = values;
    return {
      launchId: id,
      side,
      amountIn: input,
      amountOut: String(amountOut),
      inputAsset: side === "buy" ? "APT" : "MEME",
      outputAsset: side === "buy" ? "MEME" : "APT",
      netAmountIn: side === "buy" ? String(grossOrNetAmount) : null,
      grossAmountOut: side === "sell" ? String(grossOrNetAmount) : null,
      totalFee: String(totalFee),
      protocolFee: String(protocolFee),
      creatorFee: String(creatorFee),
    };
  }

  async trades(launchId, limit = 50) {
    const id = await this.assertLaunchExists(launchId);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new MemeReadError("INVALID_ARGUMENT", "limit must be an integer between 1 and 200");
    }
    if (!this.projection) return { ledgerVersion: "0", launchId: id, trades: [] };
    const snapshot = await this.projection.snapshot();
    return {
      ledgerVersion: String(snapshot.ledgerVersion),
      launchId: id,
      trades: (snapshot.trades[id] ?? []).slice(0, limit),
    };
  }

  async candles(launchId, interval, limit = 120) {
    const id = await this.assertLaunchExists(launchId);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new MemeReadError("INVALID_ARGUMENT", "limit must be an integer between 1 and 500");
    }
    const launch = await this.loadLaunch(id);
    if (!this.projection) {
      let candles;
      try {
        candles = buildMemeCandles([], launch.decimals, interval, limit);
      } catch (error) {
        throw new MemeReadError("INVALID_ARGUMENT", error.message, { cause: error });
      }
      return {
        ledgerVersion: "0",
        launchId: id,
        interval,
        priceDecimals: 8,
        tokenDecimals: launch.decimals,
        candles,
      };
    }
    const snapshot = await this.projection.snapshot();
    let candles;
    try {
      candles = buildMemeCandles(
        snapshot.trades[id] ?? [],
        launch.decimals,
        interval,
        limit,
      );
    } catch (error) {
      throw new MemeReadError("INVALID_ARGUMENT", error.message, { cause: error });
    }
    return {
      ledgerVersion: String(snapshot.ledgerVersion),
      launchId: id,
      interval,
      priceDecimals: 8,
      tokenDecimals: launch.decimals,
      candles,
    };
  }

  async marketStats(launchId) {
    const id = await this.assertLaunchExists(launchId);
    const launch = await this.loadLaunch(id);
    if (!this.projection) {
      return {
        ledgerVersion: "0",
        ...buildMemeMarketStats(launch, []),
      };
    }
    const snapshot = await this.projection.snapshot();
    return {
      ledgerVersion: String(snapshot.ledgerVersion),
      ...buildMemeMarketStats(launch, snapshot.trades[id] ?? []),
    };
  }
}
