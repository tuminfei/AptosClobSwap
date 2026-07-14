import { useState, useDeferredValue } from "react";
import { formatMarketPrice, marketPair } from "../lib/format";
import type { DepthResponse, Market } from "../types";

export function MarketList({ markets, marketId, depth, onSelect }: {
  markets: Market[];
  marketId: string;
  depth?: DepthResponse;
  onSelect: (marketId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const shown = markets.filter((market) => marketPair(market).toLowerCase().includes(deferredSearch.toLowerCase()));
  return (
    <aside className="market-panel" aria-label="Markets">
      <div className="market-panel-header"><h2>Markets</h2><span>{markets.length} {markets.length === 1 ? "pair" : "pairs"}</span></div>
      <label className="market-search"><span>Search markets</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search pair" /></label>
      <div className="market-columns"><span>Pair</span><span>Bid / Ask</span></div>
      <div className="market-list">
        {shown.map((market) => {
          const activeDepth = market.id === marketId ? depth : undefined;
          const bid = activeDepth?.bids[0] ? formatMarketPrice(activeDepth.bids[0].price, market) : "-";
          const ask = activeDepth?.asks[0] ? formatMarketPrice(activeDepth.asks[0].price, market) : "-";
          const spread = activeDepth?.asks[0] && activeDepth.bids[0]
            ? formatMarketPrice(String(BigInt(activeDepth.asks[0].price) - BigInt(activeDepth.bids[0].price)), market)
            : null;
          return <button type="button" className={`market-row${market.id === marketId ? " active" : ""}${market.enabled ? "" : " paused"}`} key={market.id} onClick={() => onSelect(market.id)}>
            <span className="market-pair"><strong>{marketPair(market)}</strong><small>Market {market.id}</small></span>
            <span className="market-prices"><strong>{bid} / {ask}</strong><small>{market.enabled ? spread ? `Spread ${spread}` : "Spread -" : "Paused"}</small></span>
          </button>;
        })}
        {shown.length === 0 && <p className="market-empty">No matching pairs</p>}
      </div>
    </aside>
  );
}
