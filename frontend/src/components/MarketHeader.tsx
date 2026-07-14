import { formatMarketPrice, formatUnits, marketPair, tokenMark } from "../lib/format";
import type { Candle, DepthResponse, Market } from "../types";

export function MarketHeader({ market, depth, candles, enabled }: {
  market: Market;
  depth?: DepthResponse;
  candles: Candle[];
  enabled: boolean;
}) {
  const latest = candles.at(-1);
  const volume = candles.reduce((sum, candle) => sum + BigInt(candle.baseVolume), 0n);
  const trades = candles.reduce((sum, candle) => sum + candle.tradeCount, 0);
  return (
    <section className="market-ticker" aria-label="Current market">
      <div className="ticker-pair">
        <span className="asset-stack" aria-hidden="true"><i>{tokenMark(market.baseSymbol).slice(0, 1)}</i><i>{tokenMark(market.quoteSymbol).slice(0, 1)}</i></span>
        <div><strong>{marketPair(market)}</strong><span>Spot market</span></div>
        <span className={enabled ? "" : "paused"}>{enabled ? "Open" : "Paused"}</span>
      </div>
      <Ticker label="Last price" value={latest ? formatMarketPrice(latest.close, market) : "-"} className="primary-stat" />
      <Ticker label="Best bid" value={depth?.bids[0] ? formatMarketPrice(depth.bids[0].price, market) : "-"} className="positive" />
      <Ticker label="Best ask" value={depth?.asks[0] ? formatMarketPrice(depth.asks[0].price, market) : "-"} className="negative" />
      <Ticker label="Chart volume" value={candles.length ? formatUnits(volume, market.baseDecimals) : "-"} />
      <Ticker label="Trades" value={candles.length ? String(trades) : "-"} />
    </section>
  );
}

function Ticker({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return <div className={`ticker-stat ${className}`}><span>{label}</span><strong>{value}</strong></div>;
}
