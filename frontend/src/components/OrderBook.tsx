import { formatMarketPrice, formatUnits } from "../lib/format";
import type { DepthLevel, DepthResponse, Market } from "../types";

export function OrderBook({ market, depth, fetching, onRefresh }: {
  market: Market;
  depth?: DepthResponse;
  fetching: boolean;
  onRefresh: () => void;
}) {
  const asks = [...(depth?.asks ?? [])].reverse();
  const bids = depth?.bids ?? [];
  const spread = depth?.asks[0] && depth.bids[0]
    ? formatMarketPrice(String(BigInt(depth.asks[0].price) - BigInt(depth.bids[0].price)), market)
    : "-";
  return (
    <aside className="depth-panel" aria-label="Order book depth">
      <div className="depth-header"><div><h2>Order book</h2><span>Ledger {depth?.ledgerVersion ?? "-"}</span></div><button className={`icon-button${fetching ? " refreshing" : ""}`} type="button" title="Refresh depth" aria-label="Refresh depth" onClick={onRefresh}>↻</button></div>
      <div className="depth-columns"><span>Price</span><span>Size</span><span>Total</span></div>
      <Levels levels={asks} market={market} side="asks" />
      <div className="spread-row"><span>Spread</span><strong>{spread}</strong></div>
      <Levels levels={bids} market={market} side="bids" />
    </aside>
  );
}

function Levels({ levels, market, side }: { levels: DepthLevel[]; market: Market; side: "asks" | "bids" }) {
  const total = levels.reduce((sum, level) => sum + BigInt(level.size), 0n);
  let cumulative = 0n;
  return <div className={`depth-list ${side}`}>{levels.map((level) => {
    cumulative += BigInt(level.size);
    const rowTotal = cumulative;
    const width = total === 0n ? 0 : Number(rowTotal * 100n / total);
    return <div className="depth-row" key={`${level.price}:${level.size}`}><i className="bar" style={{ width: `${width}%` }} /><span>{formatMarketPrice(level.price, market)}</span><span>{formatUnits(level.size, market.baseDecimals)}</span><span>{formatUnits(rowTotal, market.baseDecimals)}</span></div>;
  })}</div>;
}
