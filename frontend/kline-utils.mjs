import { formatMarketPrice, formatUnits } from "./amount-utils.mjs";

export function decimalPlaces(value) {
  const fraction = String(value).split(".")[1];
  return fraction?.length ?? 0;
}

export function marketChartPrecision(market) {
  return {
    price: decimalPlaces(formatMarketPrice(market.tickSize, market)),
    volume: market.baseDecimals,
  };
}

export function toKLineData(candles, market) {
  return candles.map((candle) => ({
    timestamp: Number(candle.startTime),
    open: Number(formatMarketPrice(candle.open, market)),
    high: Number(formatMarketPrice(candle.high, market)),
    low: Number(formatMarketPrice(candle.low, market)),
    close: Number(formatMarketPrice(candle.close, market)),
    volume: Number(formatUnits(candle.baseVolume, market.baseDecimals)),
    turnover: Number(formatUnits(candle.quoteVolume, market.quoteDecimals)),
    tradeCount: candle.tradeCount,
  }));
}
