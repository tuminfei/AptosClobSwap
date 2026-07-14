import { useQueryClient } from "@tanstack/react-query";
import { lazy, startTransition, Suspense, useEffect, useState } from "react";
import { useCandles, useDepth, useMarkets, useMarketStatus } from "./hooks/useMarketQueries";
import { marketPair, shortAddress } from "./lib/format";
import { saveAppSettings } from "./lib/settings";
import { useChainWallet } from "./providers/ChainWalletProvider";
import { useConfig } from "./providers/ConfigProvider";
import { useStatus } from "./providers/StatusProvider";
import type { ModalName } from "./types";
import { ExchangePanel } from "./components/ExchangePanel";
import { FundDialog } from "./components/FundDialog";
import { LaunchTokenDialog } from "./components/LaunchTokenDialog";
import { MarketActivity } from "./components/MarketActivity";
import { MarketHeader } from "./components/MarketHeader";
import { MarketList } from "./components/MarketList";
import { OrderBook } from "./components/OrderBook";
import { SettingsDialog } from "./components/SettingsDialog";
import { WalletDialog } from "./components/WalletDialog";

const KLineChart = lazy(() => import("./components/KLineChart").then((module) => ({ default: module.KLineChart })));

export function App() {
  const { settings, setSettings } = useConfig();
  const wallet = useChainWallet();
  const { message, kind, setStatus } = useStatus();
  const queryClient = useQueryClient();
  const markets = useMarkets(settings.apiBase);
  const [marketId, setMarketId] = useState(settings.marketId);
  const [modal, setModal] = useState<ModalName>(null);
  const [fundAsset, setFundAsset] = useState<string | null>(null);
  const [activityTab, setActivityTab] = useState<"trades" | "orders">("trades");
  const market = markets.data?.find((candidate) => candidate.id === marketId) ?? markets.data?.[0];
  const depth = useDepth(settings.apiBase, market?.id ?? "");
  const status = useMarketStatus(settings.apiBase, market?.id ?? "");
  const candles = useCandles(settings.apiBase, market?.id ?? "", "5m");

  useEffect(() => {
    if (!market || market.id === marketId) return;
    setMarketId(market.id);
  }, [market, marketId]);

  useEffect(() => {
    const error = markets.error ?? depth.error ?? status.error ?? candles.error;
    if (error instanceof Error) setStatus(`Background data update failed: ${error.message}`, "error");
  }, [candles.error, depth.error, markets.error, status.error]);

  function selectMarket(nextId: string) {
    startTransition(() => setMarketId(nextId));
    const nextSettings = { ...settings, marketId: nextId };
    setSettings(nextSettings);
    saveAppSettings(nextSettings);
  }

  function openFund(asset: string | null = null) {
    setFundAsset(asset);
    setModal("fund");
  }

  if (!market) return <div className="app-shell"><AppHeader marketId="" markets={[]} onMarket={selectMarket} onModal={setModal} /><main className="empty-state"><strong>{markets.isPending ? "Loading markets" : "No markets published yet"}</strong><span>{markets.isPending ? "The terminal will appear as soon as market discovery completes." : "Launch a token and create its APT pair to begin trading."}</span><button className="button primary" type="button" onClick={() => setModal("launch")}>Launch token</button></main><StatusBar message={message} kind={kind} /><WalletDialog open={modal === "wallet"} onClose={() => setModal(null)} /><SettingsDialog open={modal === "settings"} onClose={() => setModal(null)} /><LaunchTokenDialog open={modal === "launch"} onClose={() => setModal(null)} apiBase={settings.apiBase} /></div>;

  return <div className="app-shell">
    <AppHeader marketId={market.id} markets={markets.data ?? []} onMarket={selectMarket} onModal={setModal} />
    <MarketHeader market={market} depth={depth.data} candles={candles.data?.candles ?? []} enabled={status.data?.enabled ?? market.enabled} />
    <main className="workspace">
      <MarketList markets={markets.data ?? []} marketId={market.id} depth={depth.data} onSelect={selectMarket} />
      <section className="terminal-main" aria-label="Market chart and activity"><Suspense fallback={<section className="market-chart chart-loading">Loading chart engine...</section>}><KLineChart apiBase={settings.apiBase} market={market} /></Suspense><MarketActivity apiBase={settings.apiBase} market={market} tab={activityTab} onTab={setActivityTab} /></section>
      <OrderBook market={market} depth={depth.data} fetching={depth.isFetching} onRefresh={() => queryClient.invalidateQueries({ queryKey: ["depth", settings.apiBase, market.id] })} />
      <ExchangePanel apiBase={settings.apiBase} market={market} onFund={(asset) => openFund(asset)} onOrderPlaced={() => setActivityTab("orders")} />
    </main>
    <StatusBar message={message || `${marketPair(market)} data connected`} kind={kind} />
    <WalletDialog open={modal === "wallet"} onClose={() => setModal(null)} />
    <SettingsDialog open={modal === "settings"} onClose={() => setModal(null)} />
    <FundDialog open={modal === "fund"} onClose={() => setModal(null)} apiBase={settings.apiBase} markets={markets.data ?? []} preferredAsset={fundAsset} />
    <LaunchTokenDialog open={modal === "launch"} onClose={() => setModal(null)} apiBase={settings.apiBase} />
  </div>;
}

function AppHeader({ marketId, markets, onMarket, onModal }: { marketId: string; markets: Array<{ id: string; baseSymbol: string; quoteSymbol: string }>; onMarket: (id: string) => void; onModal: (modal: ModalName) => void }) {
  const { settings } = useConfig();
  const wallet = useChainWallet();
  return <header className="app-header"><div className="brand-block"><span className="brand-mark" aria-hidden="true" /><div><strong>Aptos CLOB Swap</strong><span>On-chain trading terminal</span></div></div><div className="header-actions"><span className="network-badge">{settings.network}</span><label className="market-control"><span>Market</span><select value={marketId} onChange={(event) => onMarket(event.target.value)}>{markets.map((market) => <option key={market.id} value={market.id}>{market.baseSymbol} / {market.quoteSymbol}</option>)}</select></label><button className="button secondary" type="button" onClick={() => onModal("launch")}>Launch token</button><button className="button secondary" type="button" onClick={() => onModal("fund")}>Manage vault</button><button className="button secondary" type="button" onClick={() => onModal("settings")}>Settings</button><button className={`button primary wallet-button${wallet.mode === "web" ? " web-wallet-active" : ""}`} type="button" onClick={() => onModal("wallet")}>{wallet.account ? `${wallet.name} ${shortAddress(wallet.account)}` : "Connect wallet"}</button></div></header>;
}

function StatusBar({ message, kind }: { message: string; kind: string }) {
  return <footer className="status-bar"><span className={`status-dot ${kind === "idle" ? "" : kind}`} /><span>{message}</span></footer>;
}
