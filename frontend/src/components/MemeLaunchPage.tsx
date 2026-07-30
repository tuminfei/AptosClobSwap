import { useQueryClient } from "@tanstack/react-query";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { formatUnits, parseUnits } from "../../amount-utils.mjs";
import {
  useMemeLaunch,
  useMemeLaunches,
  useMemeMarketStats,
  useMemeQuote,
  useMemeTemplate,
  useMemeTrades,
  useWalletBalances,
} from "../hooks/useMarketQueries";
import { shortAddress, tokenMark, tradeTime } from "../lib/format";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { useStatus } from "../providers/StatusProvider";
import type {
  MemeLaunch,
  MemeMarketPeriod,
  MemeMarketStatsResponse,
  MemeStatus,
} from "../types";
import { MemeCurveChart } from "./MemeCurveChart";
import { DialogHeading, Modal } from "./Modal";

const statusFilters: Array<{ value: MemeStatus | null; label: string }> = [
  { value: null, label: "All" },
  { value: "curve_active", label: "Live curve" },
  { value: "buy_paused", label: "Buy paused" },
  { value: "graduating", label: "Graduating" },
  { value: "clob_active", label: "CLOB" },
];

const statusLabels: Record<MemeStatus, string> = {
  created: "Created",
  curve_active: "Curve live",
  buy_paused: "Buy paused",
  graduating: "Graduating",
  clob_active: "CLOB active",
  cancelled: "Cancelled",
  emergency_paused: "Emergency paused",
};

function amount(value: string, decimals: number, precision = 6) {
  const formatted = formatUnits(value, decimals);
  const [whole, fraction = ""] = formatted.split(".");
  const trimmed = fraction.slice(0, precision).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

function percent(value: string) {
  const bps = BigInt(value);
  return `${bps / 100n}.${(bps % 100n).toString().padStart(2, "0")}%`;
}

function signedPercent(value: string | null) {
  if (value == null) return "-";
  const bps = BigInt(value);
  const absolute = bps < 0n ? -bps : bps;
  const prefix = bps > 0n ? "+" : bps < 0n ? "-" : "";
  return `${prefix}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}%`;
}

function changeClass(value: string | null) {
  if (value == null || value === "0") return "";
  return BigInt(value) > 0n ? "positive" : "negative";
}

function launchedAgo(createdAtSecs: string) {
  const elapsed = Math.max(0, Math.floor(Date.now() / 1_000) - Number(createdAtSecs));
  if (elapsed < 60) return `${elapsed}s ago`;
  if (elapsed < 3_600) return `${Math.floor(elapsed / 60)}m ago`;
  if (elapsed < 86_400) return `${Math.floor(elapsed / 3_600)}h ago`;
  return `${Math.floor(elapsed / 86_400)}d ago`;
}

function progressWidth(value: string) {
  const bounded = BigInt(value) > 10_000n ? 10_000n : BigInt(value);
  return `${Number(bounded) / 100}%`;
}

function normalizeAddress(value: string) {
  const normalized = value.toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(normalized)) return normalized;
  return `0x${normalized.slice(2).replace(/^0+/, "") || "0"}`;
}

export function MemeLaunchPage({
  apiBase,
  onOpenMarket,
}: {
  apiBase: string;
  onOpenMarket: (marketId: string) => void;
}) {
  const [filter, setFilter] = useState<MemeStatus | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "progress">("newest");
  const [createOpen, setCreateOpen] = useState(false);
  const allLaunches = useMemeLaunches(apiBase, null);
  const launches = useMemeLaunches(apiBase, filter);
  const visibleLaunches = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rows = (launches.data?.launches ?? []).filter((launch) =>
      !query
      || launch.name.toLowerCase().includes(query)
      || launch.symbol.toLowerCase().includes(query)
      || launch.launchId.includes(query));
    if (sort === "progress") {
      rows.sort((left, right) =>
        Number(BigInt(right.progress.progressBps) - BigInt(left.progress.progressBps)));
    }
    return rows;
  }, [launches.data?.launches, search, sort]);
  const summary = useMemo(() => {
    const rows = allLaunches.data?.launches ?? [];
    const curveRows = rows.filter((launch) =>
      ["created", "curve_active", "buy_paused", "emergency_paused"].includes(launch.status));
    const active = curveRows.length;
    const graduated = rows.filter((launch) => launch.status === "clob_active").length;
    const raised = curveRows.reduce((total, launch) => total + BigInt(launch.realAptReserve), 0n);
    return { active, graduated, raised: amount(raised.toString(), 8, 2) };
  }, [allLaunches.data?.launches]);

  useEffect(() => {
    const selectedVisible = visibleLaunches.some((launch) => launch.launchId === selectedId);
    if (!selectedVisible) setSelectedId(visibleLaunches[0]?.launchId ?? "");
  }, [selectedId, visibleLaunches]);

  return <main className="meme-page">
    <header className="meme-page-header">
      <div>
        <span className="meme-eyebrow">APTOS MEME LAUNCH V2</span>
        <h1>Meme Launchpad</h1>
        <p>Launch once, trade on the curve, then continue in the CLOB market.</p>
      </div>
      <button className="button primary" type="button" onClick={() => setCreateOpen(true)}>Create meme</button>
    </header>

    <section className="meme-overview" aria-label="Launchpad summary">
      <div><span>Indexed launches</span><strong>{allLaunches.data?.launchCount ?? "0"}</strong></div>
      <div><span>Live curves</span><strong className="positive">{summary.active}</strong></div>
      <div><span>CLOB markets</span><strong className="blue">{summary.graduated}</strong></div>
      <div><span>APT on curves</span><strong>{summary.raised}</strong></div>
    </section>

    <div className="meme-toolbar">
      <div className="meme-status-tabs" role="tablist" aria-label="Meme launch status">
        {statusFilters.map((item) => <button
          key={item.label}
          type="button"
          role="tab"
          aria-selected={filter === item.value}
          className={filter === item.value ? "active" : ""}
          onClick={() => {
            setFilter(item.value);
            setSelectedId("");
          }}
        >{item.label}</button>)}
      </div>
      <label className="meme-search"><span>Search launches</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, symbol or ID" /></label>
      <label className="meme-sort"><span>Sort</span><select value={sort} onChange={(event) => setSort(event.target.value as "newest" | "progress")}><option value="newest">Newest</option><option value="progress">Near graduation</option></select></label>
    </div>

    {launches.error instanceof Error && <div className="meme-api-error">Launch index unavailable: {launches.error.message}</div>}

    <div className="meme-workspace">
      <aside className="meme-list" aria-label="Meme launches">
        <div className="meme-list-heading"><span>Launches</span><span>{visibleLaunches.length}</span></div>
        {launches.isPending && <p className="meme-empty">Loading launches...</p>}
        {!launches.isPending && visibleLaunches.length === 0 && <p className="meme-empty">No launches match this view.</p>}
        {visibleLaunches.map((launch) => <button
          className={`meme-list-row${selectedId === launch.launchId ? " active" : ""}`}
          type="button"
          key={launch.launchId}
          onClick={() => setSelectedId(launch.launchId)}
          aria-label={`Open ${launch.symbol} launch`}
        >
          <TokenAvatar launch={launch} />
          <span className="meme-list-copy">
            <span><strong>{launch.symbol}</strong><i className={`meme-status ${launch.status}`}>{statusLabels[launch.status]}</i></span>
            <small>{launch.name}</small>
            <span className="meme-mini-progress"><i style={{ width: progressWidth(launch.progress.progressBps) }} /></span>
          </span>
          <span className="meme-list-metric"><strong>{percent(launch.progress.progressBps)}</strong><small>#{launch.launchId}</small></span>
        </button>)}
      </aside>

      {selectedId
        ? <MemeLaunchDetail apiBase={apiBase} launchId={selectedId} onOpenMarket={onOpenMarket} />
        : <section className="meme-detail meme-no-selection"><strong>Select a launch</strong><span>Curve state will appear here.</span></section>}
    </div>

    <MemeCreateDialog open={createOpen} onClose={() => setCreateOpen(false)} apiBase={apiBase} />
  </main>;
}

function MemeLaunchDetail({
  apiBase,
  launchId,
  onOpenMarket,
}: {
  apiBase: string;
  launchId: string;
  onOpenMarket: (marketId: string) => void;
}) {
  const launchQuery = useMemeLaunch(apiBase, launchId);
  const trades = useMemeTrades(apiBase, launchId);
  const marketStats = useMemeMarketStats(apiBase, launchId);
  const launch = launchQuery.data;
  if (!launch) return <section className="meme-detail meme-no-selection"><strong>Loading launch #{launchId}</strong></section>;

  return <>
    <section className="meme-detail">
      <header className="meme-detail-header">
        <TokenAvatar launch={launch} large />
        <div><span>Launch #{launch.launchId}</span><h2>{launch.name} <small>{launch.symbol}</small></h2><p>{shortAddress(launch.metadataAddress)} · creator {shortAddress(launch.creator)}</p></div>
        <div className="meme-detail-actions">
          <span className={`meme-status ${launch.status}`}>{statusLabels[launch.status]}</span>
          {launch.projectUri && <a className="button secondary" href={launch.projectUri} target="_blank" rel="noreferrer">Project</a>}
          {launch.marketId && <button className="button primary" type="button" onClick={() => onOpenMarket(launch.marketId!)}>Open CLOB</button>}
        </div>
      </header>

      <MemeMarketTicker launch={launch} stats={marketStats.data} />
      <MemeCurveChart apiBase={apiBase} launch={launch} stats={marketStats.data} />

      <MemeLifecycle launch={launch} />

      <div className="meme-progress-panel">
        <div><span>Graduation progress</span><strong>{percent(launch.progress.progressBps)}</strong></div>
        <div className="meme-progress-track"><i style={{ width: progressWidth(launch.progress.progressBps) }} /></div>
        <div><small>{amount(launch.realAptReserve, 8)} APT raised</small><small>{amount(launch.graduationAptThreshold, 8)} APT target</small></div>
      </div>

      <MemeInformation launch={launch} stats={marketStats.data} />

      {launch.graduation && <div className="meme-graduation-strip">
        <span>CLOB market <strong>#{launch.graduation.marketId}</strong></span>
        <span>APT liquidity <strong>{amount(launch.graduation.aptLiquidity, 8)}</strong></span>
        <span>Token liquidity <strong>{amount(launch.graduation.tokenLiquidity, launch.decimals)}</strong></span>
        <span>Initial orders <strong>{launch.graduation.initialOrderCount}</strong></span>
        <span className={launch.graduation.liquidityLocked ? "positive" : "negative"}>{launch.graduation.liquidityLocked ? "Liquidity locked" : "Unlocked"}</span>
      </div>}

      <section className="meme-trades">
        <div className="meme-section-title"><div><h3>Curve trades</h3><span>Ledger {trades.data?.ledgerVersion ?? "-"}</span></div><span>{trades.data?.trades.length ?? 0} fills</span></div>
        <div className="meme-trade-columns"><span>Time</span><span>Side</span><span>Input</span><span>Output</span><span>Fee</span><span>Trader</span></div>
        <div className="meme-trade-list">
          {trades.data?.trades.length === 0 && <p>No curve trades yet.</p>}
          {trades.data?.trades.map((trade) => {
            const buy = trade.side === "buy";
            return <div className="meme-trade-row" key={`${trade.version}:${trade.eventIndex}`}>
              <span>{trade.timestamp ? tradeTime(trade.timestamp) : "-"}</span>
              <strong className={buy ? "positive" : "negative"}>{trade.side.toUpperCase()}</strong>
              <span>{amount(trade.amountIn, buy ? 8 : launch.decimals)} {buy ? "APT" : launch.symbol}</span>
              <span>{amount(trade.amountOut, buy ? launch.decimals : 8)} {buy ? launch.symbol : "APT"}</span>
              <span>{amount(trade.feeAmount, 8)} APT</span>
              <span>{shortAddress(trade.trader)}</span>
            </div>;
          })}
        </div>
      </section>
    </section>
    {launch.status === "clob_active" || launch.status === "graduating"
      ? <MemeMarketHandoff launch={launch} onOpenMarket={onOpenMarket} />
      : <MemeTradePanel apiBase={apiBase} launch={launch} />}
  </>;
}

function MemeLifecycle({ launch }: { launch: MemeLaunch }) {
  const clob = launch.status === "clob_active";
  const graduating = launch.status === "graduating";
  return <ol className="meme-lifecycle" aria-label="Launch lifecycle">
    <li className={!graduating && !clob ? "active" : "complete"}><span>01</span><div><strong>Curve market</strong><small>Permissionless buy and sell</small></div></li>
    <li className={graduating ? "active" : clob ? "complete" : ""}><span>02</span><div><strong>Graduation</strong><small>Atomic liquidity migration</small></div></li>
    <li className={clob ? "active" : ""}><span>03</span><div><strong>CLOB market</strong><small>Order book price discovery</small></div></li>
  </ol>;
}

function MemeMarketHandoff({
  launch,
  onOpenMarket,
}: {
  launch: MemeLaunch;
  onOpenMarket: (marketId: string) => void;
}) {
  const ready = launch.status === "clob_active" && launch.marketId;
  return <aside className="meme-trade-panel meme-handoff-panel">
    <div className="meme-section-title"><div><h3>{ready ? "CLOB market ready" : "Graduation in progress"}</h3><span>{launch.symbol} / APT</span></div><span>{ready ? `Market #${launch.marketId}` : "Finalizing"}</span></div>
    <div className="meme-handoff-body">
      <span className={`meme-handoff-mark${ready ? " ready" : ""}`} aria-hidden="true">{ready ? "03" : "02"}</span>
      <div><span className="meme-eyebrow">{ready ? "EXECUTION MOVED" : "ATOMIC TRANSITION"}</span><h3>{ready ? "Trade on the order book" : "Liquidity is moving on-chain"}</h3><p>{ready ? "Curve trading is closed. The same token now trades against APT with limit orders, market-style swaps and transparent depth." : "The launch reached its threshold. The contract is creating locked liquidity and initial two-sided orders."}</p></div>
      <div className="meme-handoff-stats">
        <span><i>APT liquidity</i><strong>{launch.graduation ? amount(launch.graduation.aptLiquidity, 8) : "-"}</strong></span>
        <span><i>Token liquidity</i><strong>{launch.graduation ? amount(launch.graduation.tokenLiquidity, launch.decimals) : "-"}</strong></span>
        <span><i>Initial orders</i><strong>{launch.graduation?.initialOrderCount ?? "-"}</strong></span>
        <span><i>Liquidity</i><strong>{launch.graduation?.liquidityLocked ? "Locked" : ready ? "Pending" : "-"}</strong></span>
      </div>
      {ready
        ? <button className="button primary submit-button" type="button" onClick={() => onOpenMarket(launch.marketId!)}>Open {launch.symbol} / APT terminal</button>
        : <div className="meme-transition-status"><i /><span>This page refreshes automatically when the CLOB market is ready.</span></div>}
    </div>
  </aside>;
}

function MemeTradePanel({ apiBase, launch }: { apiBase: string; launch: MemeLaunch }) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [input, setInput] = useState("");
  const [slippageBps, setSlippageBps] = useState("100");
  const [graduateOnFill, setGraduateOnFill] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const deferredInput = useDeferredValue(input);
  const wallet = useChainWallet();
  const balances = useWalletBalances(apiBase, wallet.account, wallet.connected);
  const { setStatus } = useStatus();
  const queryClient = useQueryClient();
  const inputDecimals = side === "buy" ? 8 : launch.decimals;
  const inputAsset = side === "buy" ? "APT" : launch.symbol;
  const outputDecimals = side === "buy" ? launch.decimals : 8;
  const outputAsset = side === "buy" ? launch.symbol : "APT";
  const rawInput = useMemo(() => {
    if (!deferredInput.trim()) return null;
    try {
      const value = parseUnits(deferredInput, inputDecimals, "Trade amount");
      return BigInt(value) > 0n ? value : null;
    } catch {
      return null;
    }
  }, [deferredInput, inputDecimals]);
  const quote = useMemeQuote(apiBase, launch.launchId, side, rawInput);
  const sideAllowed = side === "buy"
    ? launch.status === "created" || launch.status === "curve_active"
    : launch.status === "curve_active" || launch.status === "buy_paused";
  const inputBalance = balances.data?.assets.find((asset) => side === "buy"
    ? asset.gasAsset
    : normalizeAddress(asset.asset) === normalizeAddress(launch.metadataAddress));
  const insufficientBalance = rawInput != null
    && inputBalance != null
    && BigInt(rawInput) > BigInt(inputBalance.wallet);
  const balanceReady = !wallet.connected || inputBalance != null;
  const formattedBalance = inputBalance
    ? amount(inputBalance.wallet, inputDecimals)
    : balances.isPending ? "Loading..." : "Unavailable";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!rawInput || !quote.data || !inputBalance || insufficientBalance) return;
    const minimumOut = BigInt(quote.data.amountOut)
      * (10_000n - BigInt(slippageBps))
      / 10_000n;
    const deadline = Math.floor(Date.now() / 1_000) + 600;
    const functionName = side === "sell"
      ? "sell_exact_in"
      : graduateOnFill ? "buy_exact_in_and_graduate" : "buy_exact_in";
    setSubmitting(true);
    setStatus(`Confirm ${side} transaction in your wallet`, "idle");
    try {
      await wallet.submitEntry("meme_launchpad", functionName, [
        launch.launchId,
        rawInput,
        minimumOut.toString(),
        String(deadline),
      ]);
      setInput("");
      setStatus(`${side === "buy" ? "Buy" : "Sell"} committed on-chain`, "ok");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["memes", apiBase] }),
        queryClient.invalidateQueries({ queryKey: ["meme", apiBase, launch.launchId] }),
        queryClient.invalidateQueries({ queryKey: ["meme-trades", apiBase, launch.launchId] }),
        queryClient.invalidateQueries({ queryKey: ["meme-candles", apiBase, launch.launchId] }),
        queryClient.invalidateQueries({ queryKey: ["meme-market-stats", apiBase, launch.launchId] }),
        queryClient.invalidateQueries({ queryKey: ["wallet-balances", apiBase, wallet.account] }),
      ]);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Meme trade failed", "error");
    } finally {
      setSubmitting(false);
    }
  }

  return <aside className="meme-trade-panel">
    <div className="meme-section-title"><div><h3>Curve trade</h3><span>{launch.symbol} / APT</span></div><span>{Number(launch.curveFeeBps) / 100}% fee</span></div>
    <div className="meme-side-tabs" role="tablist" aria-label="Curve trade side">
      <button type="button" role="tab" aria-selected={side === "buy"} className={side === "buy" ? "active buy" : ""} onClick={() => { setSide("buy"); setInput(""); }}>Buy</button>
      <button type="button" role="tab" aria-selected={side === "sell"} className={side === "sell" ? "active sell" : ""} onClick={() => { setSide("sell"); setInput(""); }}>Sell</button>
    </div>

    <form onSubmit={submit}>
      <div className="meme-amount-field">
        <span><label htmlFor="meme-pay-amount">Pay</label><em>Balance {formattedBalance}</em></span>
        <div><input id="meme-pay-amount" aria-label="Pay amount" value={input} inputMode="decimal" placeholder="0.00" onChange={(event) => setInput(event.target.value)} /><strong>{inputAsset}</strong></div>
      </div>
      <div className="meme-route-arrow" aria-hidden="true">↓</div>
      <div className="meme-receive">
        <span>Receive at least</span>
        <strong>{quote.data ? amount(
          (BigInt(quote.data.amountOut) * (10_000n - BigInt(slippageBps)) / 10_000n).toString(),
          outputDecimals,
        ) : "-"} <small>{outputAsset}</small></strong>
      </div>

      <div className="meme-quote-lines">
        <span><i>Curve output</i><strong>{quote.data ? `${amount(quote.data.amountOut, outputDecimals)} ${outputAsset}` : "-"}</strong></span>
        <span><i>Total fee</i><strong>{quote.data ? `${amount(quote.data.totalFee, 8)} APT` : "-"}</strong></span>
      </div>

      <fieldset className="meme-slippage"><legend>Slippage</legend><div>
        {["50", "100", "300"].map((value) => <button key={value} type="button" className={slippageBps === value ? "active" : ""} onClick={() => setSlippageBps(value)}>{Number(value) / 100}%</button>)}
      </div></fieldset>

      {side === "buy" && <label className="check-control meme-graduate-control"><input type="checkbox" checked={graduateOnFill} onChange={(event) => setGraduateOnFill(event.target.checked)} />Graduate atomically if threshold is reached</label>}

      {!sideAllowed && <p className="meme-trade-warning">{launch.status === "clob_active" ? "Curve trading has moved to the CLOB market." : `This side is disabled while status is ${statusLabels[launch.status]}.`}</p>}
      {insufficientBalance && <p className="meme-trade-warning">Insufficient {inputAsset} wallet balance.</p>}
      {wallet.connected && balances.error instanceof Error && <p className="meme-trade-warning">Wallet balance unavailable: {balances.error.message}</p>}
      {quote.error instanceof Error && rawInput && <p className="meme-trade-warning">{quote.error.message}</p>}

      <button className="button primary submit-button" type="submit" disabled={!wallet.connected || !balanceReady || !sideAllowed || !quote.data || insufficientBalance || submitting}>
        {!wallet.connected ? "Connect wallet" : submitting ? "Submitting..." : `${side === "buy" ? "Buy" : "Sell"} ${outputAsset}`}
      </button>
    </form>
    <div className="meme-risk-note"><strong>Curve phase</strong><span>Quotes use live reserves. A 10-minute deadline and selected minimum output are enforced on-chain.</span></div>
  </aside>;
}

function MemeCreateDialog({ open, onClose, apiBase }: { open: boolean; onClose: () => void; apiBase: string }) {
  const [templateId, setTemplateId] = useState("0");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [iconUri, setIconUri] = useState("");
  const [projectUri, setProjectUri] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const wallet = useChainWallet();
  const queryClient = useQueryClient();
  const template = useMemeTemplate(apiBase, templateId);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^(0|[1-9][0-9]*)$/.test(templateId)) {
      setMessage("Template ID must be a non-negative integer");
      return;
    }
    setSubmitting(true);
    setMessage("Confirm Meme creation in your wallet.");
    try {
      await wallet.submitEntry("meme_launchpad", "create_meme", [
        templateId,
        name.trim(),
        symbol.trim().toUpperCase(),
        iconUri.trim(),
        projectUri.trim(),
      ]);
      await queryClient.invalidateQueries({ queryKey: ["memes", apiBase] });
      setMessage("Meme created successfully.");
      setName("");
      setSymbol("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Meme creation failed");
    } finally {
      setSubmitting(false);
    }
  }

  return <Modal open={open} onClose={onClose} className="meme-create-dialog"><form onSubmit={submit}>
    <DialogHeading title="Create Meme" description="Fixed-supply launch with curve graduation to the CLOB." onClose={onClose} />
    <div className="field-grid"><label className="field"><span>Name</span><input required value={name} maxLength={32} onChange={(event) => setName(event.target.value)} placeholder="Move Fast" /></label><label className="field"><span>Symbol</span><input required value={symbol} maxLength={10} onChange={(event) => setSymbol(event.target.value)} placeholder="FAST" /></label></div>
    <label className="field"><span>Economic template</span><input required inputMode="numeric" value={templateId} onChange={(event) => setTemplateId(event.target.value)} /></label>
    <div className="field-grid"><label className="field"><span>Icon URL</span><input type="url" value={iconUri} onChange={(event) => setIconUri(event.target.value)} placeholder="https://..." /></label><label className="field"><span>Project URL</span><input type="url" value={projectUri} onChange={(event) => setProjectUri(event.target.value)} placeholder="https://..." /></label></div>
    <div className="meme-template-card">
      <header><div><span>Economic template</span><strong>#{templateId || "0"}</strong></div><i className={template.data?.enabled ? "enabled" : ""}>{template.isPending ? "Loading" : template.data?.enabled ? "Enabled" : "Unavailable"}</i></header>
      {template.data && <div className="meme-template-grid">
        <span><i>Fixed supply</i><strong>{amount(template.data.fixedSupply, template.data.decimals)} tokens</strong></span>
        <span><i>Graduation target</i><strong>{amount(template.data.graduationAptThreshold, 8)} APT</strong></span>
        <span><i>Curve fee</i><strong>{Number(template.data.curveFeeBps) / 100}%</strong></span>
        <span><i>Creator share</i><strong>{Number(template.data.creatorFeeShareBps) / 100}% of fees</strong></span>
        <span><i>CLOB taker fee</i><strong>{Number(template.data.graduation.takerFeeBps) / 100}%</strong></span>
        <span><i>Initial book</i><strong>{Number(template.data.graduation.orderCountPerSide) * 2} orders</strong></span>
      </div>}
      {template.error instanceof Error && <p>{template.error.message}</p>}
    </div>
    <p className={`faucet-message${/failed|must|error/i.test(message) ? " error" : message ? " ok" : ""}`}>{message}</p>
    <button className="button primary submit-button" type="submit" disabled={!wallet.connected || !template.data?.enabled || submitting}>{!wallet.connected ? "Connect wallet first" : submitting ? "Creating..." : !template.data?.enabled ? "Select an enabled template" : "Create Meme"}</button>
  </form></Modal>;
}

function TokenAvatar({ launch, large = false }: { launch: MemeLaunch; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <span className={`meme-token-avatar${large ? " large" : ""}`}>
    {launch.iconUri && !failed ? <img src={launch.iconUri} alt="" onError={() => setFailed(true)} /> : tokenMark(launch.symbol)}
  </span>;
}

function MemeMarketTicker({
  launch,
  stats,
}: {
  launch: MemeLaunch;
  stats?: MemeMarketStatsResponse;
}) {
  const daily = stats?.periods["24h"];
  return <section className="meme-market-ticker" aria-label="Curve market summary">
    <div className="primary">
      <span>Curve price</span>
      <strong>{stats ? amount(stats.currentPriceOctas, stats.priceDecimals, 8) : "-"} <small>APT</small></strong>
      <i>{stats?.priceSource === "last_trade" ? "Last execution" : "Live curve spot"}</i>
    </div>
    <MarketTickerStat label="24h change" value={signedPercent(daily?.changeBps ?? null)} valueClass={changeClass(daily?.changeBps ?? null)} />
    <MarketTickerStat label="24h volume" value={`${amount(daily?.aptVolume ?? "0", 8, 4)} APT`} />
    <MarketTickerStat label="Fully diluted value" value={`${amount(stats?.fullyDilutedValueOctas ?? "0", 8, 3)} APT`} />
    <MarketTickerStat label="Unique traders" value={String(stats?.allTime.traderCount ?? 0)} />
  </section>;
}

function MarketTickerStat({
  label,
  value,
  valueClass = "",
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return <div><span>{label}</span><strong className={valueClass}>{value}</strong></div>;
}

function MemeInformation({
  launch,
  stats,
}: {
  launch: MemeLaunch;
  stats?: MemeMarketStatsResponse;
}) {
  return <div className="meme-info-grid">
    <section className="meme-info-card">
      <div className="meme-info-heading"><div><h3>Market information</h3><span>Execution-derived curve analytics</span></div><i>LIVE</i></div>
      <div className="meme-period-grid">
        {(["5m", "1h", "4h", "24h"] as const).map((window) =>
          <MemePeriod key={window} window={window} period={stats?.periods[window]} />)}
      </div>
      <div className="meme-stat-grid">
        <MarketTickerStat label="All-time volume" value={`${amount(stats?.allTime.aptVolume ?? "0", 8, 4)} APT`} />
        <MarketTickerStat label="Curve trades" value={String(stats?.allTime.tradeCount ?? 0)} />
        <MarketTickerStat label="Tokens traded" value={`${amount(stats?.allTime.tokenVolume ?? "0", launch.decimals, 3)} ${launch.symbol}`} />
        <MarketTickerStat label="Sold from curve" value={percent(stats?.soldBps ?? "0")} />
      </div>
    </section>

    <section className="meme-info-card">
      <div className="meme-info-heading"><div><h3>Project overview</h3><span>On-chain launch configuration</span></div><i>#{launch.launchId}</i></div>
      <div className="meme-project-summary">
        <p>{launch.name} is a fixed-supply Aptos meme asset trading on an automated launch curve before atomic graduation into the CLOB.</p>
      </div>
      <dl className="meme-project-data">
        <div><dt>Fixed supply</dt><dd>{amount(launch.fixedSupply, launch.decimals)} {launch.symbol}</dd></div>
        <div><dt>Curve inventory</dt><dd>{amount(launch.curveTokenReserve, launch.decimals)} {launch.symbol}</dd></div>
        <div><dt>Curve fee</dt><dd>{Number(launch.curveFeeBps) / 100}%</dd></div>
        <div><dt>Created</dt><dd>{launchedAgo(launch.createdAtSecs)}</dd></div>
        <div><dt>Creator</dt><dd title={launch.creator}>{shortAddress(launch.creator)}</dd></div>
        <div><dt>Economic template</dt><dd>#{launch.templateId}</dd></div>
        <div><dt>Protocol fees</dt><dd>{amount(launch.protocolFeeBalance, 8)} APT</dd></div>
        <div><dt>Creator fees</dt><dd>{amount(launch.creatorFeeBalance, 8)} APT</dd></div>
      </dl>
    </section>
  </div>;
}

function MemePeriod({
  window,
  period,
}: {
  window: string;
  period?: MemeMarketPeriod;
}) {
  return <div>
    <span>{window}</span>
    <strong className={changeClass(period?.changeBps ?? null)}>{signedPercent(period?.changeBps ?? null)}</strong>
    <small>{period?.tradeCount ?? 0} trades · {period?.traderCount ?? 0} traders</small>
  </div>;
}
