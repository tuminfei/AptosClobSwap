import { useQueryClient } from "@tanstack/react-query";
import { startTransition, useDeferredValue, useState, type FormEvent } from "react";
import { alignDecimalInput, formatMarketPrice, formatUnits, parseMarketPrice, parseUnits } from "../../amount-utils.mjs";
import { makerAssetContext, makerOrderPreview } from "../../maker-utils.mjs";
import { extractPlacedOrders } from "../../order-utils.mjs";
import { humanizeSwapError, swapAssetContext, swapFormPreview } from "../../swap-utils.mjs";
import { useQuote, useVaultBalance } from "../hooks/useMarketQueries";
import { useConfig } from "../providers/ConfigProvider";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { useStatus } from "../providers/StatusProvider";
import type { Market, OrdersResponse, QuoteResponse } from "../types";
import { AssetRoute } from "./AssetRoute";

export function ExchangePanel({ apiBase, market, onFund, onOrderPlaced }: { apiBase: string; market: Market; onFund: (asset: string) => void; onOrderPlaced: () => void }) {
  const [tab, setTab] = useState<"swap" | "maker">("swap");
  return <aside className="exchange-panel" aria-label="Exchange">
    <div className="exchange-heading"><h2>Exchange</h2><span>{(Number(market.feeBps) / 100).toFixed(2)}% fee</span></div>
    <nav className="tabs" aria-label="Trading mode"><button className={`tab${tab === "swap" ? " active" : ""}`} type="button" onClick={() => startTransition(() => setTab("swap"))}>Swap</button><button className={`tab${tab === "maker" ? " active" : ""}`} type="button" onClick={() => startTransition(() => setTab("maker"))}>Maker</button></nav>
    {tab === "swap" ? <SwapForm apiBase={apiBase} market={market} /> : <MakerForm apiBase={apiBase} market={market} onFund={onFund} onOrderPlaced={onOrderPlaced} />}
  </aside>;
}

function SwapForm({ apiBase, market }: { apiBase: string; market: Market }) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [mode, setMode] = useState<"exact_in" | "exact_out">("exact_in");
  const [amount, setAmount] = useState("");
  const [guard, setGuard] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const deferredAmount = useDeferredValue(amount);
  const deferredGuard = useDeferredValue(guard);
  const deferredLimit = useDeferredValue(limitPrice);
  const wallet = useChainWallet();
  const queryClient = useQueryClient();
  const { setStatus } = useStatus();
  const context = swapAssetContext(market, side, mode);
  const preview = swapFormPreview(context, mode, amount, guard);
  let inputError = "";
  let params: URLSearchParams | null = null;
  try {
    if (deferredAmount && deferredGuard && deferredLimit) {
      const exactOut = mode === "exact_out";
      const amountDecimals = exactOut || side === "sell" ? market.baseDecimals : market.quoteDecimals;
      const guardDecimals = exactOut || side === "sell" ? market.quoteDecimals : market.baseDecimals;
      const rawAmount = parseUnits(deferredAmount, amountDecimals, exactOut ? "Amount out" : "Amount in");
      const rawGuard = parseUnits(deferredGuard, guardDecimals, exactOut ? "Maximum input" : "Minimum output");
      const rawLimit = parseMarketPrice(deferredLimit, market);
      params = exactOut
        ? new URLSearchParams({ side: "buy", amount_out: rawAmount, max_amount_in: rawGuard, limit_price: rawLimit })
        : new URLSearchParams({ side, amount_in: rawAmount, limit_price: rawLimit });
    }
  } catch (error) { inputError = error instanceof Error ? error.message : "Invalid swap input"; }
  const quote = useQuote(apiBase, market.id, params, mode === "exact_out");
  const liveQuote = quote.data;
  const quoteError = quote.error instanceof Error ? humanizeSwapError(quote.error.message) : "";
  const output = liveQuote ? formatUnits(liveQuote.amountOut, context.output.decimals) : preview.outputValue;
  const input = liveQuote ? formatUnits(liveQuote.amountInUsed, context.input.decimals) : preview.inputValue;

  function selectMode(next: "exact_in" | "exact_out") {
    setMode(next);
    if (next === "exact_out") setSide("buy");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!params || !liveQuote) return;
    setSubmitting(true);
    try {
      const exactOut = mode === "exact_out";
      const rawAmount = params.get(exactOut ? "amount_out" : "amount_in")!;
      const rawGuard = exactOut ? params.get("max_amount_in")! : parseUnits(guard, side === "sell" ? market.quoteDecimals : market.baseDecimals, "Minimum output");
      await wallet.submitEntry("swap_router", exactOut ? "swap_exact_out" : "swap_exact_in", [market.id, exactOut ? true : side === "buy", rawAmount, rawGuard, params.get("limit_price")!, 20]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["depth", apiBase, market.id] }),
        queryClient.invalidateQueries({ queryKey: ["trades", apiBase, market.id] }),
        queryClient.invalidateQueries({ queryKey: ["candles", apiBase, market.id] }),
        queryClient.invalidateQueries({ queryKey: ["orders", apiBase, market.id, wallet.account] }),
        queryClient.invalidateQueries({ queryKey: ["vault-balance", apiBase, wallet.account] }),
      ]);
      setStatus("Swap confirmed on chain", "ok");
    } catch (error) { setStatus(humanizeSwapError(error instanceof Error ? error.message : "Swap failed"), "error"); }
    finally { setSubmitting(false); }
  }

  return <div className="tab-view active">
    <div className="section-heading"><h1>{mode === "exact_out" ? "Exact-out buy" : "Exact-in swap"}</h1><div className="segmented"><button className={side === "buy" ? "active" : ""} type="button" onClick={() => setSide("buy")}>Buy</button><button className={side === "sell" ? "active" : ""} type="button" disabled={mode === "exact_out"} onClick={() => setSide("sell")}>Sell</button></div></div>
    <div className="swap-mode-row"><div className="segmented"><button className={mode === "exact_in" ? "active" : ""} type="button" onClick={() => selectMode("exact_in")}>Exact in</button><button className={mode === "exact_out" ? "active" : ""} type="button" onClick={() => selectMode("exact_out")}>Exact out</button></div></div>
    <form className="form-stack" onSubmit={submit}>
      <p className="precision-note">Price step {formatMarketPrice(market.tickSize, market)} {market.quoteSymbol} | Size step {formatUnits(market.lotSize, market.baseDecimals)} {market.baseSymbol}</p>
      <AssetRoute heading={context.heading} input={context.input} output={context.output} inputCaption={liveQuote ? "Estimated spent" : preview.inputCaption} inputValue={input} outputCaption={liveQuote ? mode === "exact_out" ? "Exact receive" : "Estimated receive" : preview.outputCaption} outputValue={output} outputNote={liveQuote ? `${liveQuote.fillCount} order-book fill${liveQuote.fillCount === 1 ? "" : "s"}` : quote.isFetching ? "Checking executable liquidity..." : quoteError || preview.outputNote} />
      <label className="field"><span>{context.amountLabel}</span><input value={amount} inputMode="decimal" onChange={(event) => setAmount(event.target.value)} placeholder="0.00" /></label>
      <div className="field-grid"><label className="field"><span>Limit price <small>min {formatMarketPrice(market.tickSize, market)}</small></span><input value={limitPrice} inputMode="decimal" onChange={(event) => setLimitPrice(event.target.value)} placeholder="0.00" /></label><label className="field"><span>{context.guardLabel}</span><input value={guard} inputMode="decimal" onChange={(event) => setGuard(event.target.value)} placeholder="0.00" /></label></div>
      <QuoteSummary quote={liveQuote} market={market} input={context.input} output={context.output} />
      <p className={`swap-action-hint${inputError || quoteError ? " error" : quote.isFetching ? " loading" : liveQuote ? " ready" : ""}`}>{inputError || quoteError || (quote.isFetching ? "Checking the order book without clearing the previous quote..." : liveQuote ? "Executable quote ready." : "Enter amount, guard and limit price to request a quote.")}</p>
      <button className="button primary submit-button" type="submit" disabled={!market.enabled || !wallet.connected || !liveQuote || submitting}>{submitting ? "Submitting..." : context.submitLabel}</button>
    </form>
  </div>;
}

function QuoteSummary({ quote, market, input, output }: { quote?: QuoteResponse; market: Market; input: { symbol: string; decimals: number }; output: { symbol: string; decimals: number } }) {
  const totals = quote?.fills.reduce((sum, fill) => ({ base: sum.base + BigInt(fill.baseSize), quote: sum.quote + BigInt(fill.grossQuote) }), { base: 0n, quote: 0n });
  const average = totals && totals.base > 0n ? formatMarketPrice((totals.quote * BigInt(market.priceScale) / totals.base).toString(), market) : "-";
  return <div className="quote-summary"><div><span>Expected output · {output.symbol}</span><strong>{quote ? formatUnits(quote.amountOut, output.decimals) : "-"}</strong></div><div><span>Input used · {input.symbol}</span><strong>{quote ? formatUnits(quote.amountInUsed, input.decimals) : "-"}</strong></div><div><span>Fee · {market.quoteSymbol}</span><strong>{quote ? formatUnits(quote.feeAmount, market.quoteDecimals) : "-"}</strong></div><div><span>Fills</span><strong>{quote?.fillCount ?? "-"}</strong></div><div><span>Average price</span><strong>{average}</strong></div><div><span>Worst price</span><strong>{quote ? formatMarketPrice(quote.worstPrice, market) : "-"}</strong></div></div>;
}

function MakerForm({ apiBase, market, onFund, onOrderPlaced }: { apiBase: string; market: Market; onFund: (asset: string) => void; onOrderPlaced: () => void }) {
  const [side, setSide] = useState<"bid" | "ask">("bid");
  const [price, setPrice] = useState("");
  const [size, setSize] = useState("");
  const [clientId, setClientId] = useState(() => `maker-${Date.now().toString(36)}`);
  const [postOnly, setPostOnly] = useState(true);
  const [maxMatches, setMaxMatches] = useState("20");
  const [submitting, setSubmitting] = useState(false);
  const wallet = useChainWallet();
  const { settings } = useConfig();
  const queryClient = useQueryClient();
  const { setStatus } = useStatus();
  const context = makerAssetContext(market, side);
  const vault = useVaultBalance(apiBase, wallet.account, context.locked.address);
  let preview: ReturnType<typeof makerOrderPreview> | null = null;
  let previewError = "";
  try {
    if (price && size) {
      preview = makerOrderPreview(market, side, price, size);
      if (BigInt(preview.price) === 0n || BigInt(preview.size) === 0n) throw new Error("Price and size must be greater than zero");
    }
  } catch (error) { preview = null; previewError = error instanceof Error ? error.message : "Invalid order"; }
  const enough = preview && vault.data ? BigInt(vault.data.available) >= BigInt(preview.lockedAmount) : false;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview) return;
    setSubmitting(true);
    try {
      if (BigInt(preview.size) % BigInt(market.lotSize) !== 0n) throw new Error(`Size must be a multiple of ${formatUnits(market.lotSize, market.baseDecimals)}`);
      if (!/^[1-9][0-9]*$/.test(maxMatches)) throw new Error("Max matches must be a positive integer");
      const result = await wallet.submitEntry("swap_router", "place_limit_order_with_client_id", [market.id, preview.price, preview.size, side === "bid", postOnly, clientId, Number(maxMatches)]);
      const placed = extractPlacedOrders(result.committed, settings.moduleAddress);
      if (placed.length) queryClient.setQueryData<OrdersResponse>(["orders", apiBase, market.id, wallet.account], (current) => ({ ledgerVersion: current?.ledgerVersion ?? "pending", marketId: market.id, owner: wallet.account!, orders: [...placed, ...(current?.orders ?? []).filter((order) => !placed.some((item: { orderId: string }) => item.orderId === order.orderId))] }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders", apiBase, market.id, wallet.account] }),
        queryClient.invalidateQueries({ queryKey: ["depth", apiBase, market.id] }),
        queryClient.invalidateQueries({ queryKey: ["vault-balance", apiBase, wallet.account, context.locked.address] }),
      ]);
      setClientId(`maker-${Date.now().toString(36)}`);
      onOrderPlaced();
      setStatus("Maker order confirmed and shown in My orders", "ok");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Order submission failed", "error"); }
    finally { setSubmitting(false); }
  }

  function align() {
    try {
      setPrice(formatMarketPrice((BigInt(parseMarketPrice(price, { ...market, tickSize: "1" })) / BigInt(market.tickSize) * BigInt(market.tickSize)).toString(), market));
      setSize(alignDecimalInput(size, market.baseDecimals, market.lotSize));
      setStatus("Order aligned to market precision", "ok");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Unable to align order", "error"); }
  }

  const lockedAmount = preview ? formatUnits(preview.lockedAmount, context.locked.decimals) : "-";
  const receivedAmount = preview ? formatUnits(preview.receivedAmount, context.received.decimals) : "-";
  return <div className="tab-view active"><div className="section-heading"><div><h1>Maker order</h1><p>{market.baseSymbol} / {market.quoteSymbol}</p></div><div className="segmented"><button className={side === "bid" ? "active" : ""} type="button" onClick={() => setSide("bid")}>Bid</button><button className={side === "ask" ? "active" : ""} type="button" onClick={() => setSide("ask")}>Ask</button></div></div>
    <form className="form-stack" onSubmit={submit}>
      <AssetRoute heading={context.heading} input={context.locked} output={context.received} inputCaption="Required collateral" inputValue={lockedAmount} outputCaption="If fully filled" outputValue={receivedAmount} />
      <div className="maker-vault-summary"><div><span>Vault available</span><strong>{vault.data ? formatUnits(vault.data.available, context.locked.decimals) : "-"} {context.locked.symbol}</strong></div><div><span>Locked in orders</span><strong>{vault.data ? formatUnits(vault.data.reserved, context.locked.decimals) : "-"} {context.locked.symbol}</strong></div></div>
      <p className={`maker-balance-hint${previewError || (preview && vault.data && !enough) ? " error" : vault.isFetching ? " loading" : " ready"}`}>{previewError || (preview && vault.data && !enough ? `Insufficient vault balance. This order needs ${lockedAmount} ${context.locked.symbol}.` : "Submitting moves collateral from Vault available to Locked in orders.")}<button className="precision-action" type="button" onClick={() => onFund(context.locked.address)}>Fund vault</button></p>
      <div className="field-grid"><label className="field"><span>Price <small>min {formatMarketPrice(market.tickSize, market)}</small></span><input value={price} inputMode="decimal" onChange={(event) => setPrice(event.target.value)} placeholder="0.00" /></label><label className="field"><span>Base size <small>min {formatUnits(market.lotSize, market.baseDecimals)}</small></span><input value={size} inputMode="decimal" onChange={(event) => setSize(event.target.value)} placeholder="0.00" /></label></div>
      <button className="precision-action" type="button" onClick={align}>Align order to market precision</button>
      <label className="field"><span>Client order ID</span><input value={clientId} onChange={(event) => setClientId(event.target.value)} /></label>
      <div className="maker-options"><label className="check-control"><input type="checkbox" checked={postOnly} onChange={(event) => setPostOnly(event.target.checked)} />POST_ONLY</label><label className="compact-field"><span>Max matches</span><input value={maxMatches} inputMode="numeric" onChange={(event) => setMaxMatches(event.target.value)} /></label></div>
      <button className="button primary submit-button" type="submit" disabled={!wallet.connected || !preview || !enough || submitting}>{submitting ? "Submitting..." : context.actionLabel}</button>
    </form>
  </div>;
}
