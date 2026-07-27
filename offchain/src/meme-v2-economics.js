const BPS_DENOMINATOR = 10_000n;
const MAX_U64 = 18_446_744_073_709_551_615n;
const ECONOMIC_POLICY = "economic-model-v1";

function decimal(value, path, { positive = false, maximum = MAX_U64 } = {}) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error(`${path} must be a decimal string`);
  }
  const parsed = BigInt(value);
  if (positive && parsed === 0n) throw new Error(`${path} must be positive`);
  if (parsed > maximum) throw new Error(`${path} exceeds ${maximum}`);
  return parsed;
}

function checkedU64(value, path) {
  if (value < 0n || value > MAX_U64) throw new Error(`${path} exceeds u64`);
  return value;
}

function mulDiv(left, right, denominator, path) {
  if (denominator <= 0n) throw new Error(`${path} denominator must be positive`);
  return checkedU64((left * right) / denominator, path);
}

function alignDown(value, quantum) {
  if (quantum <= 0n) throw new Error("alignment quantum must be positive");
  return value - value % quantum;
}

function alignUp(value, quantum) {
  const remainder = value % quantum;
  return remainder === 0n ? value : checkedU64(value + quantum - remainder, "aligned value");
}

function feeAmount(amount, feeBps) {
  return mulDiv(amount, feeBps, BPS_DENOMINATOR, "fee amount");
}

function splitFee(totalFee, creatorFeeShareBps) {
  const creatorFee = mulDiv(
    totalFee,
    creatorFeeShareBps,
    BPS_DENOMINATOR,
    "creator fee",
  );
  return {
    protocolFee: totalFee - creatorFee,
    creatorFee,
  };
}

export function quoteBuy(state, grossAptIn, feeBps, creatorFeeShareBps) {
  if (grossAptIn <= 0n) throw new Error("grossAptIn must be positive");
  if (state.tokenReserve <= 0n || state.virtualAptReserve <= 0n) {
    throw new Error("buy reserves must be positive");
  }
  const totalFee = feeAmount(grossAptIn, feeBps);
  const netAptIn = grossAptIn - totalFee;
  if (netAptIn <= 0n) throw new Error("buy net input rounds to zero");
  const effectiveAptReserve = state.realAptReserve + state.virtualAptReserve;
  const tokenOut = mulDiv(
    state.tokenReserve,
    netAptIn,
    effectiveAptReserve + netAptIn,
    "buy token output",
  );
  if (tokenOut <= 0n || tokenOut >= state.tokenReserve) {
    throw new Error("buy token output is outside reserve bounds");
  }
  return {
    tokenOut,
    netAptIn,
    totalFee,
    ...splitFee(totalFee, creatorFeeShareBps),
  };
}

export function quoteSell(state, tokenIn, feeBps, creatorFeeShareBps) {
  if (tokenIn <= 0n) throw new Error("tokenIn must be positive");
  if (state.tokenReserve <= 0n || state.virtualAptReserve <= 0n) {
    throw new Error("sell reserves must be positive");
  }
  const effectiveAptReserve = state.realAptReserve + state.virtualAptReserve;
  const grossAptOut = mulDiv(
    effectiveAptReserve,
    tokenIn,
    state.tokenReserve + tokenIn,
    "sell gross APT output",
  );
  if (grossAptOut <= 0n) throw new Error("sell output rounds to zero");
  if (grossAptOut > state.realAptReserve) {
    throw new Error("sell output exceeds the real APT reserve");
  }
  const totalFee = feeAmount(grossAptOut, feeBps);
  const aptOut = grossAptOut - totalFee;
  if (aptOut <= 0n) throw new Error("sell net output rounds to zero");
  return {
    aptOut,
    grossAptOut,
    totalFee,
    ...splitFee(totalFee, creatorFeeShareBps),
  };
}

function grossInputForExactNet(netTarget, feeBps) {
  if (netTarget <= 0n) return 0n;
  if (feeBps >= BPS_DENOMINATOR) {
    throw new Error("curveFeeBps leaves no net input");
  }
  let low = netTarget;
  let high = (netTarget * BPS_DENOMINATOR + (BPS_DENOMINATOR - feeBps) - 1n)
    / (BPS_DENOMINATOR - feeBps) + 1n;
  while (high - feeAmount(high, feeBps) < netTarget) high *= 2n;
  while (low < high) {
    const middle = (low + high) / 2n;
    const net = middle - feeAmount(middle, feeBps);
    if (net < netTarget) low = middle + 1n;
    else high = middle;
  }
  if (low - feeAmount(low, feeBps) !== netTarget) {
    throw new Error(`cannot represent exact net input ${netTarget}`);
  }
  return low;
}

function parseConfig(config) {
  if (config?.policy !== ECONOMIC_POLICY) {
    throw new Error(`policy must equal ${ECONOMIC_POLICY}`);
  }
  if (config.launch?.enabled !== true) throw new Error("launch.enabled must equal true");
  const values = {
    templateId: decimal(config.templateId, "templateId"),
    fixedSupply: decimal(config.launch?.fixedSupply, "launch.fixedSupply", { positive: true }),
    decimals: decimal(config.launch?.decimals, "launch.decimals", { maximum: 18n }),
    virtualAptReserve: decimal(
      config.launch?.virtualAptReserve,
      "launch.virtualAptReserve",
      { positive: true },
    ),
    graduationAptThreshold: decimal(
      config.launch?.graduationAptThreshold,
      "launch.graduationAptThreshold",
      { positive: true },
    ),
    creationFeeOctas: decimal(
      config.launch?.creationFeeOctas,
      "launch.creationFeeOctas",
    ),
    curveFeeBps: decimal(
      config.launch?.curveFeeBps,
      "launch.curveFeeBps",
      { maximum: 1_000n },
    ),
    creatorFeeShareBps: decimal(
      config.launch?.creatorFeeShareBps,
      "launch.creatorFeeShareBps",
      { maximum: BPS_DENOMINATOR },
    ),
    priceScale: decimal(
      config.graduation?.priceScale,
      "graduation.priceScale",
      { positive: true },
    ),
    sizeScale: decimal(
      config.graduation?.sizeScale,
      "graduation.sizeScale",
      { positive: true },
    ),
    tickSize: decimal(
      config.graduation?.tickSize,
      "graduation.tickSize",
      { positive: true },
    ),
    lotSize: decimal(
      config.graduation?.lotSize,
      "graduation.lotSize",
      { positive: true },
    ),
    takerFeeBps: decimal(
      config.graduation?.takerFeeBps,
      "graduation.takerFeeBps",
      { maximum: 1_000n },
    ),
    liquidityBps: decimal(
      config.graduation?.liquidityBps,
      "graduation.liquidityBps",
      { positive: true, maximum: BPS_DENOMINATOR },
    ),
    orderStepBps: decimal(
      config.graduation?.orderStepBps,
      "graduation.orderStepBps",
      { positive: true, maximum: BPS_DENOMINATOR - 1n },
    ),
    orderCountPerSide: decimal(
      config.graduation?.orderCountPerSide,
      "graduation.orderCountPerSide",
      { positive: true, maximum: 4n },
    ),
    grossBuyStepOctas: decimal(
      config.simulation?.grossBuyStepOctas,
      "simulation.grossBuyStepOctas",
      { positive: true },
    ),
    roundTripProbeGrossApt: decimal(
      config.simulation?.roundTripProbeGrossApt,
      "simulation.roundTripProbeGrossApt",
      { positive: true },
    ),
    maxTrades: decimal(
      config.simulation?.maxTrades,
      "simulation.maxTrades",
      { positive: true, maximum: 1_000_000n },
    ),
  };
  if (values.orderStepBps * values.orderCountPerSide >= BPS_DENOMINATOR) {
    throw new Error("orderStepBps * orderCountPerSide must be below 10000");
  }
  if (values.creationFeeOctas !== 0n) {
    throw new Error("creationFeeOctas must be 0 because create_meme does not charge APT");
  }
  if (values.fixedSupply < values.lotSize * values.orderCountPerSide) {
    throw new Error("fixedSupply cannot fund the initial ask ladder");
  }
  const sensitivityThresholds = config.simulation?.sensitivityGraduationThresholds;
  if (!Array.isArray(sensitivityThresholds) || sensitivityThresholds.length === 0) {
    throw new Error("simulation.sensitivityGraduationThresholds must be a non-empty array");
  }
  values.sensitivityThresholds = sensitivityThresholds.map((value, index) =>
    decimal(value, `simulation.sensitivityGraduationThresholds[${index}]`, { positive: true })
  );
  return values;
}

function applyBuy(state, quote) {
  return {
    tokenReserve: state.tokenReserve - quote.tokenOut,
    realAptReserve: state.realAptReserve + quote.netAptIn,
    virtualAptReserve: state.virtualAptReserve,
  };
}

function simulateThreshold(values, threshold) {
  let state = {
    tokenReserve: values.fixedSupply,
    realAptReserve: 0n,
    virtualAptReserve: values.virtualAptReserve,
  };
  let grossAptIn = 0n;
  let totalFees = 0n;
  let protocolFees = 0n;
  let creatorFees = 0n;
  let minimumInvariantDelta = null;
  let trades = 0n;

  while (state.realAptReserve < threshold) {
    if (trades >= values.maxTrades) {
      throw new Error(`graduation threshold was not reached within ${values.maxTrades} trades`);
    }
    const remainingNet = threshold - state.realAptReserve;
    const regularNet = values.grossBuyStepOctas
      - feeAmount(values.grossBuyStepOctas, values.curveFeeBps);
    const currentGross = remainingNet < regularNet
      ? grossInputForExactNet(remainingNet, values.curveFeeBps)
      : values.grossBuyStepOctas;
    const invariantBefore =
      (state.realAptReserve + state.virtualAptReserve) * state.tokenReserve;
    const quote = quoteBuy(
      state,
      currentGross,
      values.curveFeeBps,
      values.creatorFeeShareBps,
    );
    state = applyBuy(state, quote);
    const invariantAfter =
      (state.realAptReserve + state.virtualAptReserve) * state.tokenReserve;
    const invariantDelta = invariantAfter - invariantBefore;
    if (invariantDelta < 0n) throw new Error("constant-product invariant moved backwards");
    minimumInvariantDelta = minimumInvariantDelta == null
      || invariantDelta < minimumInvariantDelta
      ? invariantDelta
      : minimumInvariantDelta;
    grossAptIn += currentGross;
    totalFees += quote.totalFee;
    protocolFees += quote.protocolFee;
    creatorFees += quote.creatorFee;
    trades += 1n;
  }

  return {
    threshold,
    state,
    trades,
    grossAptIn,
    totalFees,
    protocolFees,
    creatorFees,
    tokensSold: values.fixedSupply - state.tokenReserve,
    minimumInvariantDelta: minimumInvariantDelta ?? 0n,
  };
}

function anchorPrice(state, values) {
  const raw = mulDiv(
    state.realAptReserve + state.virtualAptReserve,
    values.priceScale,
    state.tokenReserve,
    "anchor price",
  );
  const anchor = alignDown(raw, values.tickSize);
  if (anchor <= 0n) throw new Error("anchor price rounds to zero");
  return anchor;
}

function quoteAmountCeil(price, baseAmount, priceScale) {
  const numerator = price * baseAmount;
  return checkedU64(
    numerator / priceScale + (numerator % priceScale === 0n ? 0n : 1n),
    "quote amount",
  );
}

function buildInitialLadder(state, values) {
  const anchor = anchorPrice(state, values);
  const rawStep = mulDiv(
    anchor,
    values.orderStepBps,
    BPS_DENOMINATOR,
    "ladder step",
  );
  const step = alignUp(rawStep > 0n ? rawStep : 1n, values.tickSize);
  if (anchor <= step * values.orderCountPerSide) {
    throw new Error("initial bid ladder underflows the anchor");
  }
  const quoteBudget = mulDiv(
    state.realAptReserve,
    values.liquidityBps,
    BPS_DENOMINATOR,
    "quote budget",
  );
  const baseBudget = mulDiv(
    state.tokenReserve,
    values.liquidityBps,
    BPS_DENOMINATOR,
    "base budget",
  );
  const quotePerOrder = quoteBudget / values.orderCountPerSide;
  const askSize = alignDown(
    baseBudget / values.orderCountPerSide,
    values.lotSize,
  );
  if (quotePerOrder <= 0n || askSize <= 0n) {
    throw new Error("initial ladder inventory rounds to zero");
  }

  const orders = [];
  for (let index = 1n; index <= values.orderCountPerSide; index += 1n) {
    const price = anchor - step * index;
    const size = alignDown(
      mulDiv(quotePerOrder, values.priceScale, price, "bid size"),
      values.lotSize,
    );
    if (size <= 0n) throw new Error("initial bid size rounds to zero");
    orders.push({ side: "bid", level: index, price, size });
  }
  for (let index = 1n; index <= values.orderCountPerSide; index += 1n) {
    orders.push({
      side: "ask",
      level: index,
      price: anchor + step * index,
      size: askSize,
    });
  }
  const bidQuoteReserved = orders
    .filter(({ side }) => side === "bid")
    .reduce(
      (total, order) =>
        total + quoteAmountCeil(order.price, order.size, values.priceScale),
      0n,
    );
  const askBaseReserved = orders
    .filter(({ side }) => side === "ask")
    .reduce((total, order) => total + order.size, 0n);
  if (bidQuoteReserved > quoteBudget || askBaseReserved > baseBudget) {
    throw new Error("initial ladder exceeds its liquidity budget");
  }
  return {
    anchor,
    step,
    orders,
    quoteBudget,
    baseBudget,
    bidQuoteReserved,
    askBaseReserved,
    quoteBuffer: state.realAptReserve - bidQuoteReserved,
    baseBuffer: state.tokenReserve - askBaseReserved,
  };
}

function roundTrip(values) {
  const initial = {
    tokenReserve: values.fixedSupply,
    realAptReserve: 0n,
    virtualAptReserve: values.virtualAptReserve,
  };
  const buy = quoteBuy(
    initial,
    values.roundTripProbeGrossApt,
    values.curveFeeBps,
    values.creatorFeeShareBps,
  );
  const afterBuy = applyBuy(initial, buy);
  const sell = quoteSell(
    afterBuy,
    buy.tokenOut,
    values.curveFeeBps,
    values.creatorFeeShareBps,
  );
  return {
    grossAptIn: values.roundTripProbeGrossApt,
    tokenOut: buy.tokenOut,
    aptOut: sell.aptOut,
    lossOctas: values.roundTripProbeGrossApt - sell.aptOut,
    totalFees: buy.totalFee + sell.totalFee,
    profitable: sell.aptOut >= values.roundTripProbeGrossApt,
  };
}

function stringifyBigInts(value) {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(stringifyBigInts);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, stringifyBigInts(item)]),
    );
  }
  return value;
}

export function buildMemeV2EconomicReport(config, {
  configSha256 = null,
} = {}) {
  const values = parseConfig(config);
  const graduation = simulateThreshold(values, values.graduationAptThreshold);
  const ladder = buildInitialLadder(graduation.state, values);
  const roundTripResult = roundTrip(values);
  const sensitivity = values.sensitivityThresholds.map((threshold) => {
    const result = simulateThreshold(values, threshold);
    return {
      graduationAptThreshold: threshold,
      trades: result.trades,
      grossAptIn: result.grossAptIn,
      totalFees: result.totalFees,
      tokensSold: result.tokensSold,
      tokenReserveAtGraduation: result.state.tokenReserve,
      anchorPrice: anchorPrice(result.state, values),
    };
  });
  const checks = [
    {
      name: "graduation threshold reached exactly",
      pass: graduation.state.realAptReserve === values.graduationAptThreshold,
    },
    {
      name: "curve fee split conserves total fees",
      pass: graduation.protocolFees + graduation.creatorFees === graduation.totalFees,
    },
    {
      name: "constant-product invariant is non-decreasing",
      pass: graduation.minimumInvariantDelta >= 0n,
    },
    {
      name: "round trip is not profitable",
      pass: !roundTripResult.profitable && roundTripResult.lossOctas > 0n,
    },
    {
      name: "initial ladder has eight orders",
      pass: ladder.orders.length === 8,
    },
    {
      name: "initial ladder is tick and lot aligned",
      pass: ladder.orders.every(({ price, size }) =>
        price % values.tickSize === 0n && size % values.lotSize === 0n),
    },
    {
      name: "initial ladder remains inside liquidity budgets",
      pass: ladder.bidQuoteReserved <= ladder.quoteBudget
        && ladder.askBaseReserved <= ladder.baseBudget,
    },
    {
      name: "initial ladder leaves quote and base buffers",
      pass: ladder.quoteBuffer > 0n && ladder.baseBuffer > 0n,
    },
  ];
  const report = {
    schemaVersion: 1,
    policy: ECONOMIC_POLICY,
    templateId: values.templateId,
    configSha256,
    passed: checks.every(({ pass }) => pass),
    inputs: {
      launch: config.launch,
      graduation: config.graduation,
      simulation: config.simulation,
    },
    graduation: {
      trades: graduation.trades,
      grossAptIn: graduation.grossAptIn,
      netAptReserve: graduation.state.realAptReserve,
      totalFees: graduation.totalFees,
      protocolFees: graduation.protocolFees,
      creatorFees: graduation.creatorFees,
      tokensSold: graduation.tokensSold,
      tokenReserve: graduation.state.tokenReserve,
      minimumInvariantDelta: graduation.minimumInvariantDelta,
    },
    roundTrip: roundTripResult,
    initialLiquidity: {
      anchorPrice: ladder.anchor,
      ladderStep: ladder.step,
      bidQuoteBudget: ladder.quoteBudget,
      bidQuoteReserved: ladder.bidQuoteReserved,
      quoteBuffer: ladder.quoteBuffer,
      askBaseBudget: ladder.baseBudget,
      askBaseReserved: ladder.askBaseReserved,
      baseBuffer: ladder.baseBuffer,
      orders: ladder.orders,
    },
    sensitivity,
    checks,
  };
  return stringifyBigInts(report);
}

export function assertMemeV2EconomicReport(config, options) {
  const report = buildMemeV2EconomicReport(config, options);
  if (!report.passed) {
    throw new Error(
      `Meme V2 economic simulation failed: ${
        report.checks.filter(({ pass }) => !pass).map(({ name }) => name).join("; ")
      }`,
    );
  }
  return report;
}
