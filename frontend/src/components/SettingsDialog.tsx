import { useEffect, useState, type FormEvent } from "react";
import { createWebWalletSession, verifyWebWalletSession } from "../../web-wallet.mjs";
import { saveAppSettings, saveWebWalletSettings, type WebWalletSettings } from "../lib/settings";
import { useConfig } from "../providers/ConfigProvider";
import { Modal, DialogHeading } from "./Modal";

export function SettingsDialog({ open, onClose, onOpenWallet, reload = () => window.location.reload() }: { open: boolean; onClose: () => void; onOpenWallet?: () => void; reload?: () => void }) {
  const { settings } = useConfig();
  const [moduleAddress, setModuleAddress] = useState(settings.moduleAddress);
  const [apiBase, setApiBase] = useState(settings.apiBase);
  const [network, setNetwork] = useState(settings.network);
  const [web, setWeb] = useState<WebWalletSettings>(() => {
    try {
      const value = JSON.parse(localStorage.getItem("aptos-clob-swap-web-wallet") ?? "{}");
      return { enabled: value.enabled === true, rpcUrl: value.rpcUrl ?? "", rpcApiKey: value.rpcApiKey ?? "", privateKey: value.privateKey ?? "", chainId: value.chainId ?? null, address: value.address ?? "" };
    } catch { return { enabled: false, rpcUrl: "", rpcApiKey: "", privateKey: "", chainId: null, address: "" }; }
  });
  const [message, setMessage] = useState("Wallet extensions simulate and submit transactions; Web Wallet uses its configured RPC.");

  useEffect(() => {
    if (!open) return;
    setModuleAddress(settings.moduleAddress);
    setApiBase(settings.apiBase);
    setNetwork(settings.network);
  }, [open, settings.apiBase, settings.moduleAddress, settings.network]);

  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      const nextApp = { moduleAddress: moduleAddress.trim(), apiBase: apiBase.trim().replace(/\/$/, ""), network, marketId: settings.marketId };
      if (!/^0x[0-9a-f]+$/i.test(nextApp.moduleAddress)) throw new Error("Module address must be a valid Aptos address");
      let nextWeb = web;
      if (web.enabled) {
        const session = createWebWalletSession({ network, rpcUrl: web.rpcUrl, rpcApiKey: web.rpcApiKey, privateKey: web.privateKey });
        const verified = await verifyWebWalletSession(session, network);
        nextWeb = { ...web, address: verified.address, chainId: verified.chainId };
      }
      saveAppSettings(nextApp);
      saveWebWalletSettings(nextWeb);
      setMessage("Settings verified. Reloading the frontend...");
      reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save settings");
    }
  }

  return (
    <Modal open={open} onClose={onClose}>
      <form onSubmit={save}>
        <DialogHeading title="Connection settings" onClose={onClose} />
        <section className="wallet-signin-callout">
          <div><span className="web-wallet-mark">WW</span><span><strong>Need Web Wallet?</strong><small>Connect with an extension or enter an Ed25519 test key from the Wallet screen.</small></span></div>
          {onOpenWallet && <button className="button secondary" type="button" onClick={onOpenWallet}>Open wallet sign-in</button>}
        </section>
        <label className="field"><span>Module address</span><input value={moduleAddress} onChange={(e) => setModuleAddress(e.target.value)} placeholder="0x..." /></label>
        <label className="field"><span>Quote API</span><input value={apiBase} onChange={(e) => setApiBase(e.target.value)} /></label>
        <label className="field"><span>Wallet network</span><select value={network} onChange={(e) => setNetwork(e.target.value as typeof network)}><option value="testnet">Testnet</option><option value="devnet">Devnet</option><option value="mainnet">Mainnet</option><option value="local">Local</option></select></label>
        <label className="check-control web-wallet-toggle"><input type="checkbox" checked={web.enabled} onChange={(e) => setWeb({ ...web, enabled: e.target.checked })} /><span><strong>Use Web Wallet as active signer</strong><small>Advanced credential and RPC configuration</small></span></label>
        {web.enabled && <section className="web-wallet-settings">
          <div className="security-warning"><strong>Local testing only</strong><span>The private key is stored unencrypted in this browser origin. Never use a valuable account.</span></div>
          <label className="field"><span>Web Wallet RPC URL</span><input type="url" value={web.rpcUrl} onChange={(e) => setWeb({ ...web, rpcUrl: e.target.value })} placeholder="https://api.devnet.aptoslabs.com/v1" /></label>
          <label className="field"><span>RPC API key (Bearer)</span><input type="password" value={web.rpcApiKey} onChange={(e) => setWeb({ ...web, rpcApiKey: e.target.value })} /></label>
          <label className="field"><span>Ed25519 private key</span><input type="password" value={web.privateKey} onChange={(e) => setWeb({ ...web, privateKey: e.target.value })} /></label>
          <div className="web-wallet-identity"><span>Derived account</span><strong>{web.address || "Not configured"}</strong></div>
        </section>}
        <p className={`faucet-message${/unable|must|error/i.test(message) ? " error" : ""}`}>{message}</p>
        <button className="button primary submit-button" type="submit">Save settings</button>
      </form>
    </Modal>
  );
}
