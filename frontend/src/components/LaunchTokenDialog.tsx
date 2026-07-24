import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { parseUnits } from "../../amount-utils.mjs";
import { tokenPublicationArguments } from "../../wallet-utils.mjs";
import { api } from "../lib/api";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { DialogHeading, Modal } from "./Modal";

interface PendingMarket { tokenId: string; marketId: string; priceScale: string; tickSize: string; lotSize: string; feeBps: string }

export function LaunchTokenDialog({ open, onClose, apiBase }: { open: boolean; onClose: () => void; apiBase: string }) {
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [decimals, setDecimals] = useState("8");
  const [supply, setSupply] = useState("1000000");
  const [icon, setIcon] = useState("");
  const [project, setProject] = useState("");
  const [createMarket, setCreateMarket] = useState(true);
  const [priceStep, setPriceStep] = useState("0.0001");
  const [sizeStep, setSizeStep] = useState("0.0001");
  const [feeBps, setFeeBps] = useState("30");
  const [pending, setPending] = useState<PendingMarket | null>(null);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const wallet = useChainWallet();
  const queryClient = useQueryClient();

  async function createPendingMarket(value: PendingMarket) {
    setMessage(`Step 2 of 2: approve creation of token ${value.tokenId} / APT market.`);
    await wallet.submitEntry("token_factory", "create_apt_market", [value.tokenId, value.priceScale, value.tickSize, value.lotSize, value.feeBps]);
    setPending(null);
    await queryClient.invalidateQueries({ queryKey: ["markets", apiBase] });
    await queryClient.invalidateQueries({ queryKey: ["wallet-balances", apiBase, wallet.account] });
    setMessage(`Token ${value.tokenId} and market ${value.marketId} created successfully.`);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    try {
      if (pending) {
        await createPendingMarket(pending);
        return;
      }
      const decimalCount = Number(decimals);
      if (!Number.isInteger(decimalCount) || decimalCount < 0 || decimalCount > 18) throw new Error("Decimals must be between 0 and 18");
      if (!/^(0|[1-9][0-9]*)$/.test(feeBps) || Number(feeBps) > 1000) throw new Error("Taker fee must be an integer up to 1000 bps");
      const initialSupply = parseUnits(supply, decimalCount, "Initial supply");
      if (BigInt(initialSupply) === 0n) throw new Error("Initial supply must be greater than zero");
      const ids = createMarket ? await api.factoryIds(apiBase) : null;
      const next: PendingMarket | null = ids ? {
        ...ids,
        priceScale: (10n ** BigInt(decimalCount)).toString(),
        tickSize: parseUnits(priceStep, 8, "Minimum price step"),
        lotSize: parseUnits(sizeStep, decimalCount, "Minimum order size"),
        feeBps,
      } : null;
      if (next && (BigInt(next.tickSize) === 0n || BigInt(next.lotSize) === 0n)) throw new Error("Market precision must be greater than zero");
      setMessage(createMarket ? "Step 1 of 2: approve token publication." : "Approve token publication in your wallet.");
      await wallet.submitEntry("token_factory", "publish_token", tokenPublicationArguments({ name: name.trim(), symbol: symbol.trim().toUpperCase(), decimals: decimalCount, initialSupply, iconUri: icon.trim(), projectUri: project.trim() }));
      if (next) {
        setPending(next);
        setMessage(`Token ${next.tokenId} published. Continue with the separate market transaction.`);
      } else {
        setMessage("Token published successfully.");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Token publication failed"); }
    finally { setSubmitting(false); }
  }

  return <Modal open={open} onClose={onClose} className="launch-dialog"><form onSubmit={submit}>
    <DialogHeading title="Launch a token" description="Create a Fungible Asset and optionally open an APT market." onClose={onClose} />
    <div className="field-grid"><label className="field"><span>Name</span><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Example Token" /></label><label className="field"><span>Symbol</span><input required value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="EXT" /></label></div>
    <div className="field-grid"><label className="field"><span>Decimals</span><input required value={decimals} inputMode="numeric" onChange={(event) => setDecimals(event.target.value)} /></label><label className="field"><span>Initial supply</span><input required value={supply} inputMode="decimal" onChange={(event) => setSupply(event.target.value)} /></label></div>
    <div className="field-grid"><label className="field"><span>Icon URL</span><input value={icon} type="url" onChange={(event) => setIcon(event.target.value)} placeholder="https://..." /></label><label className="field"><span>Project URL</span><input value={project} type="url" onChange={(event) => setProject(event.target.value)} placeholder="https://..." /></label></div>
    <label className="check-control launch-market-control"><input type="checkbox" checked={createMarket} disabled={Boolean(pending)} onChange={(event) => setCreateMarket(event.target.checked)} />Create a TOKEN / APT market</label>
    {createMarket && <div className="launch-market-fields"><div className="field-grid"><label className="field"><span>Minimum price step (APT)</span><input value={priceStep} inputMode="decimal" onChange={(event) => setPriceStep(event.target.value)} /></label><label className="field"><span>Minimum order size</span><input value={sizeStep} inputMode="decimal" onChange={(event) => setSizeStep(event.target.value)} /></label></div><label className="field"><span>Taker fee (bps)</span><input value={feeBps} inputMode="numeric" onChange={(event) => setFeeBps(event.target.value)} /></label></div>}
    <p className={`faucet-message${/failed|error|must|unable/i.test(message) ? " error" : message ? " ok" : ""}`}>{message}</p>
    <button className="button primary submit-button" type="submit" disabled={!wallet.connected || submitting}>{submitting ? "Waiting for confirmation..." : pending ? "Create APT market (step 2)" : "Publish token"}</button>
  </form></Modal>;
}
