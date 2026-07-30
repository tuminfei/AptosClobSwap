export const CANDLE_INTERVALS = Object.freeze({
  "1m": 60 * 1_000,
  "5m": 5 * 60 * 1_000,
  "10m": 10 * 60 * 1_000,
  "15m": 15 * 60 * 1_000,
  "30m": 30 * 60 * 1_000,
  "1h": 60 * 60 * 1_000,
  "4h": 4 * 60 * 60 * 1_000,
  "1d": 24 * 60 * 60 * 1_000,
  "1w": 7 * 24 * 60 * 60 * 1_000,
});

export function buildCandles(trades, interval, limit = 120) {
  const intervalMs = CANDLE_INTERVALS[interval];
  if (!intervalMs) throw new Error(`Unsupported candle interval: ${interval}`);
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Candle limit must be a positive integer");

  const buckets = new Map();
  const chronological = [...trades].sort((left, right) => {
    const leftTimestamp = BigInt(left.timestamp);
    const rightTimestamp = BigInt(right.timestamp);
    return leftTimestamp === rightTimestamp ? 0 : leftTimestamp < rightTimestamp ? -1 : 1;
  });

  for (const trade of chronological) {
    const timestampMs = BigInt(trade.timestamp) / 1_000n;
    const startTime = timestampMs / BigInt(intervalMs) * BigInt(intervalMs);
    const key = startTime.toString();
    const price = BigInt(trade.price);
    const baseAmount = BigInt(trade.baseAmount);
    const quoteAmount = BigInt(trade.quoteAmount);
    const candle = buckets.get(key);
    if (!candle) {
      buckets.set(key, {
        startTime: key,
        endTime: (startTime + BigInt(intervalMs)).toString(),
        open: price,
        high: price,
        low: price,
        close: price,
        baseVolume: baseAmount,
        quoteVolume: quoteAmount,
        tradeCount: 1,
      });
      continue;
    }
    if (price > candle.high) candle.high = price;
    if (price < candle.low) candle.low = price;
    candle.close = price;
    candle.baseVolume += baseAmount;
    candle.quoteVolume += quoteAmount;
    candle.tradeCount += 1;
  }

  return [...buckets.values()].slice(-limit).map((candle) => ({
    startTime: candle.startTime,
    endTime: candle.endTime,
    open: candle.open.toString(),
    high: candle.high.toString(),
    low: candle.low.toString(),
    close: candle.close.toString(),
    baseVolume: candle.baseVolume.toString(),
    quoteVolume: candle.quoteVolume.toString(),
    tradeCount: candle.tradeCount,
  }));
}
