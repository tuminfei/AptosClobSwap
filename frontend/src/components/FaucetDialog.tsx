import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { formatUnits } from "../../amount-utils.mjs";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { useConfig } from "../providers/ConfigProvider";
import { DialogHeading, Modal } from "./Modal";

export function FaucetDialog({ open, onClose, apiBase }: { open: boolean; onClose: () => void; apiBase: string }) {
  const wallet = useChainWallet();
  const { deployment, settings } = useConfig();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<"apt" | "trading" | null>(null);
  const [message, setMessage] = useState("Fund the active Localnet signer with disposable test assets.");
  const local = settings.network === "local" && deployment.network === "local";

  async function claimApt() {
    if (!wallet.account) return;
    setPending("apt");
    try {
      const result = await api.fundApt(apiBase, wallet.account);
      await queryClient.invalidateQueries({ queryKey: ["wallet-balances", apiBase, wallet.account] });
      setMessage(`${formatUnits(result.amount, 8)} APT added for Localnet gas.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "APT Faucet failed");
    } finally { setPending(null); }
  }

  async function claimTradingFunds() {
    setPending("trading");
    try {
      await wallet.submitEntry("test_faucet", "claim", []);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vault-balance", apiBase, wallet.account] }),
        queryClient.invalidateQueries({ queryKey: ["wallet-balances", apiBase, wallet.account] }),
      ]);
      setMessage("tBASE and tQUOTE added to the wallet and trading vault.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Trading Faucet failed");
    } finally { setPending(null); }
  }

  return <Modal open={open} onClose={onClose}>
    <div className="dialog-content">
      <DialogHeading title="Localnet Faucet" description="Disposable APT and trading assets" onClose={onClose} />
      {!local && <p className="faucet-message error">Switch both the application and Web Wallet RPC to Localnet.</p>}
      {!wallet.connected && <p className="faucet-message error">Activate Web Wallet or connect an extension wallet first.</p>}
      <div className="faucet-actions">
        <button className="button secondary" type="button" disabled={!local || !wallet.connected || pending !== null} onClick={claimApt}>{pending === "apt" ? "Requesting APT..." : "Claim 1 APT"}</button>
        <button className="button primary" type="button" disabled={!local || !wallet.connected || pending !== null} onClick={claimTradingFunds}>{pending === "trading" ? "Claiming trading assets..." : "Claim tBASE + tQUOTE"}</button>
      </div>
      <p className={`faucet-message${/failed|switch|connect|error/i.test(message) ? " error" : /added/i.test(message) ? " ok" : ""}`}>{message}</p>
      <p className="security-warning"><strong>Local testing only</strong><span>Claims are unlimited and have no value outside this Localnet.</span></p>
    </div>
  </Modal>;
}
