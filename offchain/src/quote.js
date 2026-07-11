const BPS_DENOMINATOR = 10_000n;
const U64_MAX = (1n << 64n) - 1n;

export class QuoteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "QuoteError";
    this.code = code;
  }
}

export function parseU64(value, field) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new QuoteError("INVALID_ARGUMENT", `${field} must be an unsigned decimal string`);
  }
  const parsed = BigInt(value);
  if (parsed > U64_MAX) {
    throw new QuoteError("INVALID_ARGUMENT", `${field} exceeds u64`);
  }
  return parsed;
}

function quoteAmount(price, baseAmount, priceScale) {
  return (price * baseAmount) / priceScale;
}

function feeAmount(quote, feeBps) {
  return (quote * feeBps) / BPS_DENOMINATOR;
}

function alignDown(amount, lotSize) {
  return amount - (amount % lotSize);
}

function maxBaseForQuoteBudget(quoteBudget, price, priceScale, feeBps, lotSize) {
  const quoteBeforeFee = (quoteBudget * BPS_DENOMINATOR) / (BPS_DENOMINATOR + feeBps);
  return alignDown((quoteBeforeFee * priceScale) / price, lotSize);
}

function normalizeMarket(raw) {
  const priceScale = parseU64(raw.priceScale, "priceScale");
  const lotSize = parseU64(raw.lotSize, "lotSize");
  const feeBps = parseU64(raw.feeBps, "feeBps");
  if (priceScale === 0n || lotSize === 0n || feeBps > BPS_DENOMINATOR) {
    throw new QuoteError("INVALID_MARKET", "invalid market scale, lot size, or fee");
  }
  const parseLevels = (levels, side) =>
    levels.map((level, index) => ({
      price: parseU64(level.price, `${side}[${index}].price`),
      size: parseU64(level.size, `${side}[${index}].size`),
    }));
  return {
    ...raw,
    priceScale,
    lotSize,
    feeBps,
    bids: parseLevels(raw.bids ?? [], "bids").sort((a, b) =>
      a.price === b.price ? 0 : a.price > b.price ? -1 : 1,
    ),
    asks: parseLevels(raw.asks ?? [], "asks").sort((a, b) =>
      a.price === b.price ? 0 : a.price < b.price ? -1 : 1,
    ),
  };
}

export function buildDepth(rawMarket, limit = 20) {
  const market = normalizeMarket(rawMarket);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new QuoteError("INVALID_ARGUMENT", "limit must be between 1 and 100");
  }
  const serialize = (level) => ({ price: level.price.toString(), size: level.size.toString() });
  return {
    mode: "exact_in",
    marketId: String(rawMarket.marketId),
    bids: market.bids.slice(0, limit).map(serialize),
    asks: market.asks.slice(0, limit).map(serialize),
  };
}

export function quoteExactIn(rawMarket, request) {
  const market = normalizeMarket(rawMarket);
  const side = request.side;
  if (side !== "buy" && side !== "sell") {
    throw new QuoteError("INVALID_ARGUMENT", "side must be buy or sell");
  }
  const amountIn = parseU64(request.amountIn, "amountIn");
  const limitPrice = parseU64(request.limitPrice, "limitPrice");
  if (amountIn === 0n || limitPrice === 0n) {
    throw new QuoteError("INVALID_ARGUMENT", "amountIn and limitPrice must be non-zero");
  }

  let amountInUsed = 0n;
  let amountOut = 0n;
  let totalFee = 0n;
  let remainingBase = side === "buy"
    ? maxBaseForQuoteBudget(amountIn, limitPrice, market.priceScale, market.feeBps, market.lotSize)
    : amountIn;
  if (remainingBase === 0n || (side === "sell" && remainingBase % market.lotSize !== 0n)) {
    throw new QuoteError("INVALID_ARGUMENT", "amountIn is below one lot or is not lot-aligned");
  }
  const fills = [];
  const levels = side === "buy" ? market.asks : market.bids;

  for (const level of levels) {
    const crosses = side === "buy" ? level.price <= limitPrice : level.price >= limitPrice;
    if (!crosses || remainingBase === 0n) break;

    let baseSize = remainingBase < level.size ? remainingBase : level.size;
    baseSize = alignDown(baseSize, market.lotSize);
    if (baseSize === 0n) continue;

    const grossQuote = quoteAmount(level.price, baseSize, market.priceScale);
    const fee = feeAmount(grossQuote, market.feeBps);
    const inputUsed = side === "buy" ? grossQuote + fee : baseSize;
    const output = side === "buy" ? baseSize : grossQuote - fee;
    if (side === "buy" && amountInUsed + inputUsed > amountIn) {
      throw new QuoteError("INVALID_MARKET", "book fill exceeds the chain-compatible quote budget");
    }

    remainingBase -= baseSize;
    amountInUsed += inputUsed;
    amountOut += output;
    totalFee += fee;
    fills.push({
      price: level.price.toString(),
      baseSize: baseSize.toString(),
      grossQuote: grossQuote.toString(),
      fee: fee.toString(),
    });
  }

  if (fills.length === 0) {
    throw new QuoteError("NO_LIQUIDITY", "no order-book liquidity crosses the limit price");
  }
  return {
    marketId: String(rawMarket.marketId),
    side,
    amountIn: amountIn.toString(),
    amountInUsed: amountInUsed.toString(),
    amountInUnused: (amountIn - amountInUsed).toString(),
    amountOut: amountOut.toString(),
    feeAmount: totalFee.toString(),
    limitPrice: limitPrice.toString(),
    worstPrice: fills.at(-1).price,
    fillCount: fills.length,
    fills,
  };
}

export function quoteExactOut(rawMarket, request) {
  const market = normalizeMarket(rawMarket);
  if (request.side !== "buy") {
    throw new QuoteError(
      "UNSUPPORTED_EXACT_OUT_SIDE",
      "exact-out is supported only for buys in the MVP",
    );
  }
  const amountOut = parseU64(request.amountOut, "amountOut");
  const maxAmountIn = parseU64(request.maxAmountIn, "maxAmountIn");
  const limitPrice = parseU64(request.limitPrice, "limitPrice");
  if (amountOut === 0n || maxAmountIn === 0n || limitPrice === 0n) {
    throw new QuoteError("INVALID_ARGUMENT", "amountOut, maxAmountIn, and limitPrice must be non-zero");
  }
  if (amountOut % market.lotSize !== 0n) {
    throw new QuoteError("INVALID_ARGUMENT", "amountOut must be lot-aligned");
  }

  let remainingBase = amountOut;
  let amountInUsed = 0n;
  let totalFee = 0n;
  const fills = [];
  for (const level of market.asks) {
    if (level.price > limitPrice || remainingBase === 0n) break;
    let baseSize = remainingBase < level.size ? remainingBase : level.size;
    baseSize = alignDown(baseSize, market.lotSize);
    if (baseSize === 0n) continue;

    const grossQuote = quoteAmount(level.price, baseSize, market.priceScale);
    const fee = feeAmount(grossQuote, market.feeBps);
    amountInUsed += grossQuote + fee;
    totalFee += fee;
    remainingBase -= baseSize;
    fills.push({
      price: level.price.toString(),
      baseSize: baseSize.toString(),
      grossQuote: grossQuote.toString(),
      fee: fee.toString(),
    });
  }

  if (remainingBase > 0n) {
    throw new QuoteError("INSUFFICIENT_LIQUIDITY", "full exact-out amount is not available within the limit price");
  }
  if (amountInUsed > maxAmountIn) {
    throw new QuoteError("MAX_AMOUNT_IN", "exact-out quote exceeds maxAmountIn");
  }
  return {
    mode: "exact_out",
    marketId: String(rawMarket.marketId),
    side: "buy",
    amountOut: amountOut.toString(),
    maxAmountIn: maxAmountIn.toString(),
    amountInUsed: amountInUsed.toString(),
    amountInUnused: (maxAmountIn - amountInUsed).toString(),
    feeAmount: totalFee.toString(),
    limitPrice: limitPrice.toString(),
    worstPrice: fills.at(-1).price,
    fillCount: fills.length,
    fills,
  };
}
