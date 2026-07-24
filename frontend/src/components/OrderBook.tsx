import { formatMarketPrice, formatUnits } from "../lib/format";
import type { BookSelection, DepthLevel, DepthResponse, Market } from "../types";

export function OrderBook({ market, depth, fetching, selection, onRefresh, onSelectLevel }: {
  market: Market;
  depth?: DepthResponse;
  fetching: boolean;
  selection?: BookSelection | null;
  onRefresh: () => void;
  onSelectLevel: (level: DepthLevel, side: "asks" | "bids") => void;
}) {
  const asks = [...(depth?.asks ?? [])].reverse();
  const bids = depth?.bids ?? [];
  const levelCount = asks.length + bids.length;
  const spread = depth?.asks[0] && depth.bids[0]
    ? formatMarketPrice(String(BigInt(depth.asks[0].price) - BigInt(depth.bids[0].price)), market)
    : "-";
  return (
    <aside className="depth-panel" aria-label="Order book depth">
      <div className="depth-header"><div><h2>Order book</h2><span>{depth ? `${levelCount} level${levelCount === 1 ? "" : "s"} · Ledger ${depth.ledgerVersion}` : "Connecting depth..."}</span></div><button className={`icon-button${fetching ? " refreshing" : ""}`} type="button" title="Refresh depth" aria-label="Refresh depth" onClick={onRefresh}>↻</button></div>
      <div className="depth-columns"><span>Price</span><span>Size</span><span>Total</span></div>
      <Levels levels={asks} market={market} side="asks" fetching={fetching} selection={selection} onSelectLevel={onSelectLevel} />
      <div className="spread-row"><span>Spread</span><strong>{spread}</strong></div>
      <Levels levels={bids} market={market} side="bids" fetching={fetching} selection={selection} onSelectLevel={onSelectLevel} />
    </aside>
  );
}

function Levels({ levels, market, side, fetching, selection, onSelectLevel }: {
  levels: DepthLevel[];
  market: Market;
  side: "asks" | "bids";
  fetching: boolean;
  selection?: BookSelection | null;
  onSelectLevel: (level: DepthLevel, side: "asks" | "bids") => void;
}) {
  const total = levels.reduce((sum, level) => sum + BigInt(level.size), 0n);
  let cumulative = 0n;
  if (levels.length === 0) {
    return <div className={`depth-list ${side}`}><div className="depth-empty"><strong>{fetching ? "Syncing..." : `No open ${side}`}</strong><span>{fetching ? "Checking the latest ledger state" : "New limit orders will appear here"}</span></div></div>;
  }
  return <div className={`depth-list ${side}`}>{levels.map((level) => {
    cumulative += BigInt(level.size);
    const rowTotal = cumulative;
    const width = total === 0n ? 0 : Number(rowTotal * 100n / total);
    const price = formatMarketPrice(level.price, market);
    const size = formatUnits(level.size, market.baseDecimals);
    const selected = selection?.side === side && selection.price === level.price;
    return <button className={`depth-row${selected ? " selected" : ""}`} type="button" aria-label={`Use ${side === "asks" ? "ask" : "bid"} price ${price}, size ${size}`} title={`Prepare a ${side === "asks" ? "bid" : "ask"} at this price`} onClick={() => onSelectLevel(level, side)} key={`${level.price}:${level.size}`}><i className="bar" style={{ width: `${width}%` }} /><span>{price}</span><span>{size}</span><span>{formatUnits(rowTotal, market.baseDecimals)}</span></button>;
  })}</div>;
}
