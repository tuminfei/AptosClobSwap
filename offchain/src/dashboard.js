const DASHBOARD_WINDOWS = Object.freeze({
  "24h": 24 * 60 * 60 * 1_000,
  "7d": 7 * 24 * 60 * 60 * 1_000,
  all: null,
});

function integer(value) {
  try { return BigInt(value ?? 0); } catch { return 0n; }
}

function timestampMs(trade) {
  return integer(trade.timestamp) / 1_000n;
}

function sum(items, field) {
  return items.reduce((total, item) => total + integer(item[field]), 0n);
}

function levelSize(levels) {
  return levels.reduce((total, level) => total + integer(level.size), 0n);
}

function ratioBps(numerator, denominator) {
  if (denominator === 0n) return null;
  return (numerator * 10_000n / denominator).toString();
}

function marketChangeBps(trades) {
  if (trades.length < 2) return "0";
  const chronological = [...trades].sort((left, right) => (
    timestampMs(left) < timestampMs(right) ? -1 : timestampMs(left) > timestampMs(right) ? 1 : 0
  ));
  const open = integer(chronological[0].price);
  const close = integer(chronological.at(-1).price);
  return ratioBps(close - open, open) ?? "0";
}

function marketSpreadBps(bestBid, bestAsk) {
  if (bestBid === null || bestAsk === null) return null;
  const midpointTwice = bestBid + bestAsk;
  return ratioBps((bestAsk - bestBid) * 2n, midpointTwice);
}

function metadataFor(config, fallback) {
  return {
    id: String(config?.id ?? fallback?.marketId ?? "0"),
    baseAsset: config?.baseAsset ?? fallback?.baseAsset ?? "",
    quoteAsset: config?.quoteAsset ?? fallback?.quoteAsset ?? "",
    baseSymbol: config?.baseSymbol ?? fallback?.baseSymbol ?? "BASE",
    quoteSymbol: config?.quoteSymbol ?? fallback?.quoteSymbol ?? "QUOTE",
    baseDecimals: Number(config?.baseDecimals ?? fallback?.baseDecimals ?? 0),
    quoteDecimals: Number(config?.quoteDecimals ?? fallback?.quoteDecimals ?? 0),
    priceScale: String(config?.priceScale ?? fallback?.priceScale ?? "1"),
    sizeScale: String(config?.sizeScale ?? fallback?.sizeScale ?? "1"),
    tickSize: String(config?.tickSize ?? fallback?.tickSize ?? "1"),
    lotSize: String(config?.lotSize ?? fallback?.lotSize ?? "1"),
    feeBps: String(config?.feeBps ?? fallback?.feeBps ?? "0"),
    enabled: Boolean(config?.enabled ?? fallback?.enabled ?? true),
  };
}

export function buildDashboard(snapshot, marketConfigs = [], windowName = "24h", nowMs = Date.now()) {
  if (!Object.hasOwn(DASHBOARD_WINDOWS, windowName)) {
    throw new Error("dashboard window must be one of 24h, 7d, or all");
  }
  const duration = DASHBOARD_WINDOWS[windowName];
  const windowStart = duration === null ? null : BigInt(nowMs - duration);
  const snapshotMarkets = snapshot.markets ?? {};
  const configById = new Map(marketConfigs.map((market) => [String(market.id), market]));
  const marketIds = new Set([...Object.keys(snapshotMarkets), ...configById.keys()]);
  const recentTrades = [];
  const globalMakers = new Set();
  const globalTraders = new Set();

  const markets = [...marketIds].map((marketId) => {
    const book = snapshotMarkets[marketId] ?? {};
    const metadata = metadataFor(configById.get(marketId), { ...book, marketId });
    const allTrades = snapshot.trades?.[marketId] ?? [];
    const trades = allTrades
      .filter((trade) => windowStart === null || timestampMs(trade) >= windowStart)
      .sort((left, right) => (
        timestampMs(left) > timestampMs(right) ? -1 : timestampMs(left) < timestampMs(right) ? 1 : 0
      ));
    const orders = snapshot.orders?.[marketId] ?? [];
    const bids = book.bids ?? [];
    const asks = book.asks ?? [];
    const bestBid = bids.length > 0 ? integer(bids[0].price) : null;
    const bestAsk = asks.length > 0 ? integer(asks[0].price) : null;
    const prices = trades.map((trade) => integer(trade.price));
    const makers = new Set(orders.map((order) => String(order.owner ?? "")).filter(Boolean));
    const traders = new Set(trades.map((trade) => String(trade.user ?? "")).filter(Boolean));
    makers.forEach((owner) => globalMakers.add(owner));
    traders.forEach((owner) => globalTraders.add(owner));

    for (const trade of trades) {
      recentTrades.push({
        marketId,
        baseSymbol: metadata.baseSymbol,
        quoteSymbol: metadata.quoteSymbol,
        timestamp: String(trade.timestamp),
        side: trade.side,
        price: String(trade.price),
        baseAmount: String(trade.baseAmount),
        quoteAmount: String(trade.quoteAmount ?? "0"),
        user: trade.user ?? null,
        hash: trade.hash ?? null,
      });
    }

    return {
      ...metadata,
      tradeCount: trades.length,
      retainedTradeCount: allTrades.length,
      buyCount: trades.filter((trade) => trade.side === "buy").length,
      sellCount: trades.filter((trade) => trade.side === "sell").length,
      traderCount: traders.size,
      baseVolume: sum(trades, "baseAmount").toString(),
      quoteVolume: sum(trades, "quoteAmount").toString(),
      lastPrice: trades[0]?.price == null ? null : String(trades[0].price),
      highPrice: prices.length === 0 ? null : prices.reduce((high, price) => price > high ? price : high).toString(),
      lowPrice: prices.length === 0 ? null : prices.reduce((low, price) => price < low ? price : low).toString(),
      changeBps: marketChangeBps(trades),
      lastTradeAt: trades[0]?.timestamp == null ? null : String(trades[0].timestamp),
      bestBid: bestBid?.toString() ?? null,
      bestAsk: bestAsk?.toString() ?? null,
      spreadBps: marketSpreadBps(bestBid, bestAsk),
      bidDepth: levelSize(bids).toString(),
      askDepth: levelSize(asks).toString(),
      bidLevels: bids.length,
      askLevels: asks.length,
      openOrderCount: orders.length,
      makerCount: makers.size,
    };
  }).sort((left, right) => {
    if (right.tradeCount !== left.tradeCount) return right.tradeCount - left.tradeCount;
    const leftTrade = integer(left.lastTradeAt);
    const rightTrade = integer(right.lastTradeAt);
    if (leftTrade !== rightTrade) return leftTrade > rightTrade ? -1 : 1;
    const leftId = integer(left.id);
    const rightId = integer(right.id);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });

  recentTrades.sort((left, right) => (
    timestampMs(left) > timestampMs(right) ? -1 : timestampMs(left) < timestampMs(right) ? 1 : 0
  ));
  const totalTrades = markets.reduce((total, market) => total + market.tradeCount, 0);

  return {
    ledgerVersion: String(snapshot.ledgerVersion ?? "0"),
    generatedAt: String(nowMs),
    window: windowName,
    windowStart: windowStart?.toString() ?? null,
    summary: {
      marketCount: markets.length,
      enabledMarketCount: markets.filter((market) => market.enabled).length,
      activeMarketCount: markets.filter((market) => market.tradeCount > 0).length,
      liquidMarketCount: markets.filter((market) => market.bidLevels > 0 && market.askLevels > 0).length,
      totalTrades,
      buyTrades: markets.reduce((total, market) => total + market.buyCount, 0),
      sellTrades: markets.reduce((total, market) => total + market.sellCount, 0),
      openOrders: markets.reduce((total, market) => total + market.openOrderCount, 0),
      makerCount: globalMakers.size,
      traderCount: globalTraders.size,
    },
    markets,
    recentTrades: recentTrades.slice(0, 30),
  };
}

export function isDashboardWindow(value) {
  return Object.hasOwn(DASHBOARD_WINDOWS, value);
}
