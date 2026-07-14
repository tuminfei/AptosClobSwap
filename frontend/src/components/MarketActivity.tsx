import { useQueryClient } from "@tanstack/react-query";
import { startTransition } from "react";
import { formatMarketPrice, formatUnits, tradeTime } from "../lib/format";
import { useOrders, useTrades } from "../hooks/useMarketQueries";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { useStatus } from "../providers/StatusProvider";
import type { Market, OrdersResponse } from "../types";

export function MarketActivity({ apiBase, market, tab, onTab }: { apiBase: string; market: Market; tab: "trades" | "orders"; onTab: (tab: "trades" | "orders") => void }) {
  const wallet = useChainWallet();
  const trades = useTrades(apiBase, market.id);
  const orders = useOrders(apiBase, market.id, wallet.account);
  const queryClient = useQueryClient();
  const { setStatus } = useStatus();
  const activeLedger = tab === "trades" ? trades.data?.ledgerVersion : orders.data?.ledgerVersion;

  async function cancel(orderId: string, clientOrderId: string | null) {
    try {
      await wallet.submitEntry("swap_router", clientOrderId ? "cancel_order_by_client_id" : "cancel_order", [market.id, clientOrderId ?? orderId]);
      queryClient.setQueryData<OrdersResponse>(["orders", apiBase, market.id, wallet.account], (current) => current ? { ...current, orders: current.orders.filter((order) => order.orderId !== orderId) } : current);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders", apiBase, market.id, wallet.account] }),
        queryClient.invalidateQueries({ queryKey: ["depth", apiBase, market.id] }),
        queryClient.invalidateQueries({ queryKey: ["vault-balance", apiBase, wallet.account] }),
      ]);
      setStatus("Order cancelled", "ok");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Order cancellation failed", "error"); }
  }

  return (
    <section className="recent-trades" aria-label="Recent trades">
      <div className="recent-trades-heading"><div className="activity-tabs" role="tablist" aria-label="Market activity">
        <button className={tab === "trades" ? "active" : ""} type="button" role="tab" aria-selected={tab === "trades"} onClick={() => startTransition(() => onTab("trades"))}>Market trades</button>
        <button className={tab === "orders" ? "active" : ""} type="button" role="tab" aria-selected={tab === "orders"} onClick={() => startTransition(() => onTab("orders"))}>My orders{wallet.account ? ` (${orders.data?.orders.length ?? 0})` : ""}</button>
      </div><span>Ledger {activeLedger ?? "-"}</span></div>
      {tab === "trades" ? <div className="activity-panel"><div className="trade-columns"><span>Time</span><span>Side</span><span>Price</span><span>Base amount</span></div><div className="trade-list" aria-live="polite">
        {trades.isPending && <p className="trade-empty">Loading market trades...</p>}
        {!trades.isPending && (trades.data?.trades.length ?? 0) === 0 && <p className="trade-empty">No trades yet</p>}
        {trades.data?.trades.map((trade, index) => <div className="trade-row" key={`${trade.timestamp}:${index}`}><span>{tradeTime(trade.timestamp)}</span><span className={trade.side}>{trade.side.toUpperCase()}</span><span>{formatMarketPrice(trade.price, market)}</span><span>{formatUnits(trade.baseAmount, market.baseDecimals)}</span></div>)}
      </div></div> : <div className="activity-panel"><div className="order-columns"><span>Side</span><span>Price</span><span>Remaining</span><span>Client ID</span><span>Action</span></div><div className="order-list" aria-live="polite">
        {!wallet.account && <p className="trade-empty">Connect a wallet to view your open orders</p>}
        {wallet.account && orders.isPending && <p className="trade-empty">Loading open orders...</p>}
        {wallet.account && !orders.isPending && (orders.data?.orders.length ?? 0) === 0 && <p className="trade-empty">No open orders for this market</p>}
        {orders.data?.orders.map((order) => <div className="order-row" key={order.orderId}><span className={`order-side ${order.isBid ? "bid" : "ask"}`}>{order.isBid ? "Bid" : "Ask"}</span><span>{formatMarketPrice(order.price, market)}</span><span>{formatUnits(order.size, market.baseDecimals)}</span><span className="order-client-id">{order.clientOrderId || `#${order.orderId}`}</span><button className="order-cancel" type="button" onClick={() => cancel(order.orderId, order.clientOrderId)}>Cancel</button></div>)}
      </div></div>}
    </section>
  );
}
