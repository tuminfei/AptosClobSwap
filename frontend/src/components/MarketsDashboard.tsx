import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useDashboard } from "../hooks/useMarketQueries";
import { formatMarketPrice, formatUnits, shortAddress, tradeTime } from "../lib/format";
import type { DashboardMarket, DashboardWindow } from "../types";

const windows: Array<{ value: DashboardWindow; label: string }> = [
  { value: "24h", label: "24H" },
  { value: "7d", label: "7D" },
  { value: "all", label: "ALL" },
];

function compactUnits(value: string, decimals: number) {
  const formatted = formatUnits(value, decimals);
  const numeric = Number(formatted);
  if (!Number.isFinite(numeric)) return formatted;
  return new Intl.NumberFormat(undefined, {
    notation: Math.abs(numeric) >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(numeric) < 100 ? 3 : 2,
  }).format(numeric);
}

function price(value: string | null, market: DashboardMarket) {
  return value === null ? "-" : formatMarketPrice(value, market);
}

function percentFromBps(value: string | null, signed = false) {
  if (value === null) return "-";
  const percent = Number(value) / 100;
  return `${signed && percent > 0 ? "+" : ""}${percent.toFixed(2)}%`;
}

function updatedTime(value: string) {
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function MarketsDashboard({ apiBase, onSelectMarket }: { apiBase: string; onSelectMarket: (marketId: string) => void }) {
  const [window, setWindow] = useState<DashboardWindow>("24h");
  const dashboard = useDashboard(apiBase, window);
  const queryClient = useQueryClient();
  const data = dashboard.data;
  const buyShare = data?.summary.totalTrades ? Math.round(data.summary.buyTrades / data.summary.totalTrades * 100) : 0;
  const sellShare = data?.summary.totalTrades ? 100 - buyShare : 0;

  return <main className="dashboard-page">
    <header className="dashboard-toolbar">
      <div><h1>All markets dashboard</h1><p>Indexed execution, order-book liquidity and participant activity across every CLOB market.</p></div>
      <div className="dashboard-controls">
        <div className="dashboard-window" role="tablist" aria-label="Dashboard data window">
          {windows.map((item) => <button key={item.value} type="button" role="tab" aria-selected={window === item.value} className={window === item.value ? "active" : ""} onClick={() => setWindow(item.value)}>{item.label}</button>)}
        </div>
        <button className={`icon-button${dashboard.isFetching ? " refreshing" : ""}`} type="button" title="Refresh dashboard" aria-label="Refresh dashboard" onClick={() => queryClient.invalidateQueries({ queryKey: ["dashboard", apiBase, window] })}>↻</button>
      </div>
    </header>

    <div className="dashboard-index-status"><span><i />Live index</span><span>Ledger {data?.ledgerVersion ?? "-"}</span><span>Updated {data ? updatedTime(data.generatedAt) : "-"}</span><span>{window === "all" ? "Retained history" : `${window.toUpperCase()} activity window`}</span></div>

    {dashboard.error instanceof Error && <div className="dashboard-error">Dashboard update failed: {dashboard.error.message}</div>}
    {!data && dashboard.isPending && <div className="dashboard-loading">Aggregating all markets...</div>}

    {data && <>
      <section className="dashboard-kpis" aria-label="All market statistics">
        <DashboardKpi label="Markets online" value={`${data.summary.enabledMarketCount} / ${data.summary.marketCount}`} detail={`${data.summary.liquidMarketCount} two-sided books`} tone="blue" />
        <DashboardKpi label="Active markets" value={String(data.summary.activeMarketCount)} detail={`within ${window.toUpperCase()}`} tone="green" />
        <DashboardKpi label="Executed trades" value={data.summary.totalTrades.toLocaleString()} detail={`${data.summary.traderCount} active traders`} tone="gold" />
        <DashboardKpi label="Open maker orders" value={data.summary.openOrders.toLocaleString()} detail={`${data.summary.makerCount} liquidity providers`} tone="purple" />
        <DashboardKpi label="Buy / sell flow" value={`${buyShare}% / ${sellShare}%`} detail={`${data.summary.buyTrades} buys · ${data.summary.sellTrades} sells`} tone="split" />
      </section>

      <section className="dashboard-market-section" aria-labelledby="dashboard-market-title">
        <div className="dashboard-section-heading"><div><h2 id="dashboard-market-title">Market performance</h2><p>Volume stays denominated in each market's own assets.</p></div><span>{data.markets.length} pairs</span></div>
        <div className="dashboard-table-scroll">
          <div className="dashboard-market-table">
            <div className="dashboard-market-columns"><span>Market</span><span>Last / range</span><span>Change</span><span>Volume</span><span>Trades</span><span>Order flow</span><span>Book</span><span>Spread</span><span>Status</span></div>
            {data.markets.map((market) => <button className="dashboard-market-row" type="button" key={market.id} aria-label={`Open ${market.baseSymbol} / ${market.quoteSymbol} market`} onClick={() => onSelectMarket(market.id)}>
              <span className="dashboard-pair"><i>{market.baseSymbol.slice(0, 1)}{market.quoteSymbol.slice(0, 1)}</i><span><strong>{market.baseSymbol} / {market.quoteSymbol}</strong><small>Market {market.id} · {market.feeBps} bps</small></span></span>
              <span><strong>{price(market.lastPrice, market)}</strong><small>{price(market.lowPrice, market)} – {price(market.highPrice, market)}</small></span>
              <span className={BigInt(market.changeBps) >= 0n ? "positive" : "negative"}><strong>{percentFromBps(market.changeBps, true)}</strong><small>{market.lastTradeAt ? tradeTime(market.lastTradeAt) : "No trades"}</small></span>
              <span><strong>{compactUnits(market.quoteVolume, market.quoteDecimals)} {market.quoteSymbol}</strong><small>{compactUnits(market.baseVolume, market.baseDecimals)} {market.baseSymbol}</small></span>
              <span><strong>{market.tradeCount.toLocaleString()}</strong><small>{market.traderCount} traders</small></span>
              <span><strong className="positive">{market.buyCount} B</strong><small className="negative">{market.sellCount} S</small></span>
              <span><strong>{market.openOrderCount}</strong><small>{market.makerCount} makers</small></span>
              <span><strong>{percentFromBps(market.spreadBps)}</strong><small>{market.bidLevels} / {market.askLevels} levels</small></span>
              <span><strong className={`market-health ${market.enabled ? market.bidLevels && market.askLevels ? "healthy" : "thin" : "paused"}`}>{market.enabled ? market.bidLevels && market.askLevels ? "Liquid" : "Thin" : "Paused"}</strong><small>{compactUnits(market.bidDepth, market.baseDecimals)} / {compactUnits(market.askDepth, market.baseDecimals)}</small></span>
            </button>)}
          </div>
        </div>
      </section>

      <div className="dashboard-lower-grid">
        <section className="dashboard-flow" aria-labelledby="flow-title"><div className="dashboard-section-heading"><div><h2 id="flow-title">Execution flow</h2><p>Direction of indexed swaps in this window.</p></div></div><div className="flow-track" aria-label={`${buyShare}% buys and ${sellShare}% sells`}><span className="buy-flow" style={{ width: `${buyShare}%` }} /><span className="sell-flow" style={{ width: `${sellShare}%` }} /></div><div className="flow-legend"><span><i className="buy-dot" />Buys<strong>{data.summary.buyTrades.toLocaleString()}</strong></span><span><i className="sell-dot" />Sells<strong>{data.summary.sellTrades.toLocaleString()}</strong></span></div><div className="liquidity-summary"><div><span>Two-sided books</span><strong>{data.summary.liquidMarketCount}</strong></div><div><span>Open orders</span><strong>{data.summary.openOrders.toLocaleString()}</strong></div><div><span>Liquidity providers</span><strong>{data.summary.makerCount.toLocaleString()}</strong></div></div></section>
        <section className="dashboard-recent" aria-labelledby="recent-title"><div className="dashboard-section-heading"><div><h2 id="recent-title">Cross-market tape</h2><p>Latest executions from every pair.</p></div><span>{data.recentTrades.length} events</span></div><div className="dashboard-trade-columns"><span>Time</span><span>Pair</span><span>Side</span><span>Price</span><span>Size</span><span>Trader</span></div><div className="dashboard-trade-list">{data.recentTrades.length === 0 ? <p>No executions in this window.</p> : data.recentTrades.map((trade, index) => {
          const market = data.markets.find((candidate) => candidate.id === trade.marketId);
          return <div className="dashboard-trade-row" key={`${trade.hash ?? trade.timestamp}-${index}`}><span>{tradeTime(trade.timestamp)}</span><strong>{trade.baseSymbol} / {trade.quoteSymbol}</strong><span className={trade.side === "buy" ? "positive" : "negative"}>{trade.side.toUpperCase()}</span><span>{market ? price(trade.price, market) : trade.price}</span><span>{market ? compactUnits(trade.baseAmount, market.baseDecimals) : trade.baseAmount}</span><span>{trade.user ? shortAddress(trade.user) : "-"}</span></div>;
        })}</div></section>
      </div>
    </>}
  </main>;
}

function DashboardKpi({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: string }) {
  return <div className={`dashboard-kpi ${tone}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>;
}
