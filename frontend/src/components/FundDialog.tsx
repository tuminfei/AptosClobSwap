import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatUnits, parseUnits } from "../../amount-utils.mjs";
import { marketFundingAssets } from "../../maker-utils.mjs";
import { useVaultBalance } from "../hooks/useMarketQueries";
import { shortAddress, tokenMark } from "../lib/format";
import { useChainWallet } from "../providers/ChainWalletProvider";
import type { Market, VaultBalanceResponse } from "../types";
import { DialogHeading, Modal } from "./Modal";

type FundingAsset = {
  key: string;
  address: string;
  symbol: string;
  decimals: number;
  marketIds: string[];
  pairs: string[];
};

function assetKind(asset: FundingAsset) {
  return asset.key === "0xa" && asset.symbol.toUpperCase() === "APT" ? "Native gas token" : "Fungible asset";
}

function AssetPicker({ assets, selected, onSelect }: {
  assets: FundingAsset[];
  selected: FundingAsset | null;
  onSelect: (key: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeWithEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeWithEscape);
    };
  }, [menuOpen]);

  return <div className="vault-asset-field">
    <span>Token</span>
    <div className="vault-asset-picker" ref={pickerRef}>
      <button
        className="vault-asset-trigger"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        aria-label={`Select token${selected ? `, ${selected.symbol}` : ""}`}
        disabled={assets.length === 0}
        onClick={() => setMenuOpen((value) => !value)}
      >
        {selected ? <>
          <i>{tokenMark(selected.symbol)}</i>
          <span><strong>{selected.symbol}</strong><small>{assetKind(selected)} · {selected.decimals} decimals</small></span>
          <code>{shortAddress(selected.address)}</code>
        </> : <span><strong>No supported tokens</strong><small>Create a market before funding the vault.</small></span>}
        <b className="vault-asset-chevron" aria-hidden="true" />
      </button>
      {menuOpen && <div className="vault-asset-menu" role="listbox" aria-label="Supported tokens">
        {assets.map((item) => <button
          className={item.key === selected?.key ? "selected" : ""}
          type="button"
          role="option"
          aria-selected={item.key === selected?.key}
          key={item.key}
          onClick={() => {
            onSelect(item.key);
            setMenuOpen(false);
          }}
        >
          <i>{tokenMark(item.symbol)}</i>
          <span><strong>{item.symbol}</strong><small>{assetKind(item)} · {item.decimals} decimals</small></span>
          <code>{shortAddress(item.address)}</code>
        </button>)}
      </div>}
    </div>
  </div>;
}

export function FundDialog({ open, onClose, apiBase, markets, preferredAsset }: {
  open: boolean;
  onClose: () => void;
  apiBase: string;
  markets: Market[];
  preferredAsset: string | null;
}) {
  const assets = useMemo(() => marketFundingAssets(markets) as FundingAsset[], [markets]);
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [assetKey, setAssetKey] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("Vault balances are tracked separately for each token.");
  const [submitting, setSubmitting] = useState(false);
  const wallet = useChainWallet();
  const queryClient = useQueryClient();
  const asset = assets.find((candidate) => candidate.key === assetKey) ?? null;
  const balance = useVaultBalance(apiBase, wallet.account, asset?.address ?? "", open);
  const available = BigInt(balance.data?.available ?? "0");
  const reserved = BigInt(balance.data?.reserved ?? "0");

  useEffect(() => {
    if (!open) return;
    const selected = assets.find((asset) => asset.address.toLowerCase() === preferredAsset?.toLowerCase()) ?? assets[0];
    setAssetKey(selected?.key ?? "");
    setMessage("Select a token to manage its available and locked vault balance.");
  }, [open, preferredAsset, assets]);

  useEffect(() => {
    setAmount("");
    setMessage(mode === "deposit"
      ? "Deposit tokens from the connected wallet into the trading vault."
      : "Withdraw available funds to the connected wallet. Locked order funds cannot be withdrawn.");
  }, [assetKey, mode]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!asset) return setMessage("Select a supported market token");
    setSubmitting(true);
    try {
      const action = mode === "deposit" ? "Deposit" : "Withdrawal";
      const rawAmount = parseUnits(amount, asset.decimals, `${action} amount`);
      if (BigInt(rawAmount) === 0n) throw new Error(`${action} amount must be greater than zero`);
      if (mode === "withdraw" && BigInt(rawAmount) > available) {
        throw new Error(`Only ${formatUnits(available, asset.decimals)} ${asset.symbol} is available to withdraw`);
      }
      await wallet.submitEntry("swap_vault", mode, [asset.address, rawAmount]);
      queryClient.setQueryData<VaultBalanceResponse>(["vault-balance", apiBase, wallet.account, asset.address], (current) => current ? {
        ...current,
        available: (BigInt(current.available) + (mode === "deposit" ? BigInt(rawAmount) : -BigInt(rawAmount))).toString(),
      } : current);
      await queryClient.invalidateQueries({ queryKey: ["vault-balance", apiBase, wallet.account, asset.address] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-balances", apiBase, wallet.account] });
      setMessage(mode === "deposit"
        ? `${amount} ${asset.symbol} deposited into the trading vault.`
        : `${amount} ${asset.symbol} withdrawn to ${shortAddress(wallet.account ?? "")}.`);
      setAmount("");
    } catch (error) {
      const detail = error instanceof Error ? error.message : `${mode === "deposit" ? "Deposit" : "Withdrawal"} failed`;
      setMessage(/EINSUFFICIENT_AVAILABLE/i.test(detail) || /swap_vault.*\(0x2\)/i.test(detail)
        ? `Only the available ${asset.symbol} balance can be withdrawn. Cancel open orders first to release locked funds.`
        : /EINSUFFICIENT_BALANCE/i.test(detail)
        ? mode === "deposit" ? `Wallet ${asset.symbol} balance is insufficient.` : `Vault ${asset.symbol} available balance is insufficient.`
        : detail);
    } finally { setSubmitting(false); }
  }

  return <Modal open={open} onClose={onClose} className="vault-dialog"><form onSubmit={submit}>
    <DialogHeading title="Trading vault" description={`Manage ${assets.length} supported token${assets.length === 1 ? "" : "s"}.`} onClose={onClose} />
    <div className="segmented vault-tabs" role="tablist" aria-label="Vault action"><button className={mode === "deposit" ? "active" : ""} type="button" role="tab" aria-selected={mode === "deposit"} onClick={() => setMode("deposit")}>Deposit</button><button className={mode === "withdraw" ? "active" : ""} type="button" role="tab" aria-selected={mode === "withdraw"} onClick={() => setMode("withdraw")}>Withdraw</button></div>
    <AssetPicker assets={assets} selected={asset} onSelect={setAssetKey} />
    <section className="vault-balance-summary" aria-label="Current vault balance">
      <div><span>Available</span><strong>{asset && balance.data ? formatUnits(available, asset.decimals) : "-"}<small>{asset?.symbol}</small></strong></div>
      <div><span>Locked in orders</span><strong>{asset && balance.data ? formatUnits(reserved, asset.decimals) : "-"}<small>{asset?.symbol}</small></strong></div>
      <div><span>Total in vault</span><strong>{asset && balance.data ? formatUnits(available + reserved, asset.decimals) : "-"}<small>{asset?.symbol}</small></strong></div>
      {balance.isFetching && balance.data && <span className="vault-sync">Syncing</span>}
    </section>
    {mode === "withdraw" && <div className="vault-destination"><span>Withdraw to connected wallet</span><strong>{wallet.account ?? "Connect a wallet first"}</strong></div>}
    <label className="field"><span id="vault-amount-label">{mode === "deposit" ? "Deposit amount" : "Withdrawal amount"}</span><div className="amount-with-action"><input aria-labelledby="vault-amount-label" value={amount} inputMode="decimal" onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />{mode === "withdraw" && <button type="button" disabled={!balance.data || available === 0n} onClick={() => asset && setAmount(formatUnits(available, asset.decimals))}>Max</button>}</div></label>
    {balance.error && <p className="faucet-message error">Unable to read Vault balance: {balance.error.message}</p>}
    <p className={`faucet-message${/failed|insufficient|only|cannot|select/i.test(message) ? " error" : /deposited|withdrawn/i.test(message) ? " ok" : ""}`}>{message}</p>
    <button className={`button submit-button ${mode === "deposit" ? "primary" : "withdraw-button"}`} type="submit" disabled={!wallet.connected || !asset || submitting || (mode === "withdraw" && !balance.data)}>{submitting ? mode === "deposit" ? "Depositing..." : "Withdrawing..." : mode === "deposit" ? "Deposit to trading vault" : "Withdraw to wallet"}</button>
  </form></Modal>;
}
