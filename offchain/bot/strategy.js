const BPS = 10_000n;

function alignDown(value, step) {
  return value - value % step;
}

function alignUp(value, step) {
  const remainder = value % step;
  return remainder === 0n ? value : value + step - remainder;
}

function maximum(left, right) {
  return left > right ? left : right;
}

function minimum(left, right) {
  return left < right ? left : right;
}

function clamp(value, lower, upper) {
  return maximum(lower, minimum(value, upper));
}

function absolute(value) {
  return value < 0n ? -value : value;
}

function randomInteger(random, minimumValue, maximumValue) {
  if (minimumValue === maximumValue) return minimumValue;
  return minimumValue + Math.min(
    maximumValue - minimumValue,
    Math.floor(random() * (maximumValue - minimumValue + 1)),
  );
}

function randomLotSize(random, lotSize, minimumLots, maximumLots) {
  const range = maximumLots - minimumLots;
  const biased = Math.pow(random(), 2.2);
  const lots = minimumLots + Math.min(range, Math.floor(biased * (range + 1)));
  return BigInt(lots) * lotSize;
}

export function normalRandom(random) {
  const first = Math.max(random(), Number.EPSILON);
  const second = random();
  return Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second);
}

export function createSeededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ result >>> 15, result | 1);
    result ^= result + Math.imul(result ^ result >>> 7, result | 61);
    return ((result ^ result >>> 14) >>> 0) / 4_294_967_296;
  };
}

export function buildLiquidityPlan(config, market, cycle, sessionId, random = () => 0.5) {
  const bestBid = market.bestBid == null ? null : BigInt(market.bestBid);
  const bestAsk = market.bestAsk == null ? null : BigInt(market.bestAsk);
  const observedMidpoint = bestBid !== null && bestAsk !== null
    ? (bestBid + bestAsk) / 2n
    : bestBid ?? bestAsk ?? config.anchorPrice;
  const priceDistance = absolute(observedMidpoint - config.anchorPrice);
  const deviationBps = priceDistance * BPS / config.anchorPrice;
  if (deviationBps > config.maxPriceDeviationBps) {
    throw new Error(`Market midpoint exceeds anchor guard: ${deviationBps} bps`);
  }

  const meanReversionBps = config.priceMeanReversionBps ?? 0n;
  const volatilityTicks = config.priceVolatilityTicks ?? 0;
  const maxCycleMoveBps = config.maxCycleMoveBps ?? BPS;
  const reversion = (config.anchorPrice - observedMidpoint) * meanReversionBps / BPS;
  const shock = BigInt(Math.round(normalRandom(random) * volatilityTicks)) * config.tickSize;
  const maximumMove = maximum(config.tickSize, observedMidpoint * maxCycleMoveBps / BPS);
  const unboundedMidpoint = observedMidpoint + reversion + shock;
  const midpoint = alignDown(
    clamp(unboundedMidpoint, maximum(config.tickSize, observedMidpoint - maximumMove), observedMidpoint + maximumMove),
    config.tickSize,
  );
  const randomizedDeviation = absolute(midpoint - config.anchorPrice) * BPS / config.anchorPrice;
  if (randomizedDeviation > config.maxPriceDeviationBps) {
    throw new Error(`Random midpoint exceeds anchor guard: ${randomizedDeviation} bps`);
  }

  const minimumSpreadBps = config.minSpreadBps ?? config.spreadBps;
  const maximumSpreadBps = config.maxSpreadBps ?? config.spreadBps;
  const spreadBps = BigInt(randomInteger(random, Number(minimumSpreadBps), Number(maximumSpreadBps)));
  const halfSpread = maximum(config.tickSize, midpoint * spreadBps / (BPS * 2n));
  const jitterLimit = config.levelJitterTicks ?? 0;
  const fallbackOrderLots = Number(config.orderSize / config.lotSize);
  const minimumOrderLots = config.minOrderLots ?? fallbackOrderLots;
  const maximumOrderLots = config.maxOrderLots ?? fallbackOrderLots;
  const orders = [];
  const orderCount = config.batchOrderCount ?? config.levels * 2;
  const firstOrderIsBid = random() < 0.5;

  for (let orderIndex = 0; orderIndex < orderCount; orderIndex += 1) {
    const level = randomInteger(random, 0, config.levels - 1);
    const isBid = orderIndex % 2 === 0 ? firstOrderIsBid : !firstOrderIsBid;
    const levelBaseTicks = level * (jitterLimit + 1);
    const offset = BigInt(levelBaseTicks + randomInteger(random, 0, jitterLimit)) * config.tickSize;
    let price = isBid
      ? alignDown(maximum(config.tickSize, midpoint - halfSpread - offset), config.tickSize)
      : alignUp(midpoint + halfSpread + offset, config.tickSize);
    if (isBid && bestAsk !== null && bestAsk > config.tickSize) {
      price = minimum(price, bestAsk - config.tickSize);
    }
    if (!isBid && bestBid !== null) price = maximum(price, bestBid + config.tickSize);
    const size = randomLotSize(random, config.lotSize, minimumOrderLots, maximumOrderLots);
    const side = isBid ? "b" : "a";
    orders.push({
      clientOrderId: `bot-${sessionId}-${side}${cycle}-${orderIndex}`.slice(0, 32),
      isBid,
      price: price.toString(),
      size: size.toString(),
    });
  }
  const bidPrices = orders.filter((order) => order.isBid).map((order) => BigInt(order.price));
  const askPrices = orders.filter((order) => !order.isBid).map((order) => BigInt(order.price));
  return {
    observedMidpoint: observedMidpoint.toString(),
    midpoint: midpoint.toString(),
    spreadBps: spreadBps.toString(),
    bestBid: bidPrices.reduce(maximum).toString(),
    bestAsk: askPrices.reduce(minimum).toString(),
    orders,
  };
}

function quoteCeil(price, size, scale) {
  const numerator = price * size;
  return (numerator + scale - 1n) / scale;
}

function withFee(amount, feeBps) {
  return amount + (amount * feeBps + BPS - 1n) / BPS;
}

export function chooseTestTrade(config, market, random) {
  const choice = Math.floor(random() * 3);
  const fallbackTradeLots = Number(config.tradeSize / config.lotSize);
  const tradeSize = randomLotSize(
    random,
    config.lotSize,
    config.minTradeLots ?? fallbackTradeLots,
    config.maxTradeLots ?? fallbackTradeLots,
  );
  const bestBid = market.bestBid == null ? config.anchorPrice : BigInt(market.bestBid);
  const bestAsk = market.bestAsk == null ? config.anchorPrice : BigInt(market.bestAsk);
  const buyLimit = alignUp(bestAsk + config.tickSize, config.tickSize);
  const sellLimit = alignDown(maximum(config.tickSize, bestBid - config.tickSize), config.tickSize);
  const buyBudget = withFee(quoteCeil(buyLimit, tradeSize, config.priceScale), config.feeBps);

  if (choice === 0) {
    return {
      kind: "exact_in_buy",
      functionName: "swap_exact_in",
      args: [config.marketId.toString(), true, buyBudget.toString(), tradeSize.toString(), buyLimit.toString(), config.maxMatchLimit],
    };
  }
  if (choice === 1) {
    const gross = sellLimit * tradeSize / config.priceScale;
    const net = gross - gross * config.feeBps / BPS;
    const minimumOut = net * 95n / 100n;
    return {
      kind: "exact_in_sell",
      functionName: "swap_exact_in",
      args: [config.marketId.toString(), false, tradeSize.toString(), minimumOut.toString(), sellLimit.toString(), config.maxMatchLimit],
    };
  }
  return {
    kind: "exact_out_buy",
    functionName: "swap_exact_out",
    args: [config.marketId.toString(), true, tradeSize.toString(), buyBudget.toString(), buyLimit.toString(), config.maxMatchLimit],
  };
}
