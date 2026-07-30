import { buildCandles } from "./candles.js";

const APT_DECIMALS = 8;
const BPS_DENOMINATOR = 10_000n;

export const MEME_MARKET_WINDOWS = Object.freeze({
  "5m": 5 * 60 * 1_000,
  "1h": 60 * 60 * 1_000,
  "4h": 4 * 60 * 60 * 1_000,
  "24h": 24 * 60 * 60 * 1_000,
});

function timestampMs(value) {
  if (value == null || !/^[0-9]+$/.test(String(value))) return null;
  return BigInt(value) / 1_000n;
}

function normalizeTrade(trade, decimals) {
  const tokenAmount = BigInt(trade.side === "buy" ? trade.amountOut : trade.amountIn);
  const aptAmount = BigInt(trade.side === "buy" ? trade.amountIn : trade.amountOut);
  const timeMs = timestampMs(trade.timestamp);
  if (tokenAmount === 0n || aptAmount === 0n || timeMs == null) return null;
  const tokenScale = 10n ** BigInt(decimals);
  return {
    ...trade,
    timestampMs: timeMs,
    price: aptAmount * tokenScale / tokenAmount,
    tokenAmount,
    aptAmount,
  };
}

function normalizedTrades(trades, decimals) {
  return trades
    .map((trade) => normalizeTrade(trade, decimals))
    .filter(Boolean)
    .sort((left, right) => {
      if (left.timestampMs !== right.timestampMs) {
        return left.timestampMs < right.timestampMs ? -1 : 1;
      }
      const leftVersion = BigInt(left.version);
      const rightVersion = BigInt(right.version);
      return leftVersion === rightVersion ? 0 : leftVersion < rightVersion ? -1 : 1;
    });
}

function signedBps(current, baseline) {
  if (baseline == null || baseline === 0n) return null;
  return ((current - baseline) * BPS_DENOMINATOR / baseline).toString();
}

function sum(rows, field) {
  return rows.reduce((total, row) => total + row[field], 0n);
}

function periodStats(rows, currentPrice, nowMs, windowMs) {
  const start = BigInt(nowMs - windowMs);
  const recent = rows.filter((trade) => trade.timestampMs >= start);
  const prices = recent.map((trade) => trade.price);
  const traders = new Set(recent.map((trade) => trade.trader.toLowerCase()));
  const buyers = new Set(recent
    .filter((trade) => trade.side === "buy")
    .map((trade) => trade.trader.toLowerCase()));
  const sellers = new Set(recent
    .filter((trade) => trade.side === "sell")
    .map((trade) => trade.trader.toLowerCase()));
  return {
    changeBps: recent.length > 0 ? signedBps(currentPrice, recent[0].price) : null,
    highPriceOctas: prices.length > 0
      ? prices.reduce((highest, price) => price > highest ? price : highest).toString()
      : null,
    lowPriceOctas: prices.length > 0
      ? prices.reduce((lowest, price) => price < lowest ? price : lowest).toString()
      : null,
    aptVolume: sum(recent, "aptAmount").toString(),
    tokenVolume: sum(recent, "tokenAmount").toString(),
    tradeCount: recent.length,
    buyCount: recent.filter((trade) => trade.side === "buy").length,
    sellCount: recent.filter((trade) => trade.side === "sell").length,
    traderCount: traders.size,
    buyerCount: buyers.size,
    sellerCount: sellers.size,
  };
}

export function curveSpotPriceOctas(launch) {
  const tokenReserve = BigInt(launch.curveTokenReserve);
  if (tokenReserve === 0n) return 0n;
  const aptReserve = BigInt(launch.virtualAptReserve) + BigInt(launch.realAptReserve);
  return aptReserve * 10n ** BigInt(launch.decimals) / tokenReserve;
}

export function buildMemeCandles(trades, decimals, interval, limit = 120) {
  const normalized = normalizedTrades(trades, decimals);
  return buildCandles(normalized.map((trade) => ({
    timestamp: (trade.timestampMs * 1_000n).toString(),
    price: trade.price.toString(),
    baseAmount: trade.tokenAmount.toString(),
    quoteAmount: trade.aptAmount.toString(),
  })), interval, limit);
}

export function buildMemeMarketStats(launch, trades, nowMs = Date.now()) {
  const normalized = normalizedTrades(trades, launch.decimals);
  const latest = normalized.at(-1) ?? null;
  const currentPrice = latest?.price ?? curveSpotPriceOctas(launch);
  const tokenScale = 10n ** BigInt(launch.decimals);
  const fixedSupply = BigInt(launch.fixedSupply);
  const curveTokenReserve = BigInt(launch.curveTokenReserve);
  const circulatingSupply = fixedSupply > curveTokenReserve
    ? fixedSupply - curveTokenReserve
    : 0n;
  const soldBps = fixedSupply === 0n
    ? 0n
    : circulatingSupply * BPS_DENOMINATOR / fixedSupply;
  const periods = Object.fromEntries(Object.entries(MEME_MARKET_WINDOWS)
    .map(([window, windowMs]) => [
      window,
      periodStats(normalized, currentPrice, nowMs, windowMs),
    ]));
  const allTraders = new Set(normalized.map((trade) => trade.trader.toLowerCase()));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    launchId: String(launch.launchId),
    priceDecimals: APT_DECIMALS,
    currentPriceOctas: currentPrice.toString(),
    priceSource: latest ? "last_trade" : "curve_spot",
    fullyDilutedValueOctas: (currentPrice * fixedSupply / tokenScale).toString(),
    circulatingSupply: circulatingSupply.toString(),
    soldBps: soldBps.toString(),
    allTime: {
      aptVolume: sum(normalized, "aptAmount").toString(),
      tokenVolume: sum(normalized, "tokenAmount").toString(),
      tradeCount: normalized.length,
      traderCount: allTraders.size,
    },
    periods,
    lastTradeAt: latest ? latest.timestampMs.toString() : null,
  };
}
