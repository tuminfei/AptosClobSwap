import { useEffect, useState, type FormEvent } from "react";
import { useWallet } from "@aptos-labs/wallet-adapter-react";
import { useQueryClient } from "@tanstack/react-query";
import { useWalletBalances } from "../hooks/useMarketQueries";
import { formatUnits, shortAddress, tokenMark } from "../lib/format";
import { loadWebWalletSettings, type WebWalletSettings } from "../lib/settings";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { useConfig } from "../providers/ConfigProvider";
import { Modal, DialogHeading } from "./Modal";

export function WalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const adapter = useWallet();
  const chain = useChainWallet();
  const { deployment, settings } = useConfig();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<"extension" | "web">("extension");
  const [web, setWeb] = useState<WebWalletSettings>(loadWebWalletSettings);
  const [showPrivateKey, setShowPrivateKey] = useState(false);
  const [message, setMessage] = useState("");
  const [activating, setActivating] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const portfolio = useWalletBalances(settings.apiBase, chain.account, open && chain.connected);
  const updated = portfolio.data?.generatedAt
    ? new Date(Number(portfolio.data.generatedAt)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;

  useEffect(() => {
    if (!open) return;
    const saved = loadWebWalletSettings();
    setMethod(chain.mode);
    setWeb({
      ...saved,
      enabled: true,
      rpcUrl: saved.rpcUrl || deployment.restUrl || "https://api.devnet.aptoslabs.com/v1",
    });
    setShowPrivateKey(false);
    setMessage("");
    setConfirmSignOut(false);
  }, [open]);

  async function activateWebWallet(event: FormEvent) {
    event.preventDefault();
    setActivating(true);
    setMessage("Verifying account and network...");
    try {
      const verified = await chain.activateWebWallet({
        network: settings.network,
        rpcUrl: web.rpcUrl,
        rpcApiKey: web.rpcApiKey,
        privateKey: web.privateKey,
      });
      setMessage(`Web Wallet ${shortAddress(verified.address)} is ready`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to activate Web Wallet");
    } finally {
      setActivating(false);
    }
  }

  async function signOut() {
    await chain.signOut();
    setConfirmSignOut(false);
    setMethod("extension");
    setMessage("Signed out");
  }

  return (
    <Modal open={open} onClose={onClose} className="wallet-dialog">
      <div className="dialog-content">
        <DialogHeading title="Wallet" description={chain.connected ? `Personal balances · ${settings.network} ${chain.name}` : "Sign in with an extension or a Devnet test key"} onClose={onClose} />
        {chain.connected && (
          <div className="connected-wallet">
            <div><strong>{chain.name}</strong><span>{chain.account}</span><small>{settings.network} · active signer</small></div>
            <button className="button danger" type="button" onClick={() => chain.mode === "web" ? setConfirmSignOut(true) : signOut()}>Sign out</button>
          </div>
        )}
        {confirmSignOut && <div className="wallet-signout-confirm" role="alert">
          <div><strong>Remove this Web Wallet?</strong><span>Signing out deletes the saved private key and RPC API key from this browser.</span></div>
          <div><button className="button secondary" type="button" onClick={() => setConfirmSignOut(false)}>Cancel</button><button className="button danger" type="button" onClick={signOut}>Sign out & clear key</button></div>
        </div>}
        {chain.connected && <section className="wallet-portfolio" aria-labelledby="wallet-assets-title">
          <div className="wallet-portfolio-heading"><div><span id="wallet-assets-title">Personal asset balances</span><small>{portfolio.data ? `${portfolio.data.assets.length} assets${updated ? ` · updated ${updated}` : ""}` : "Wallet and Trading Vault"}</small></div><button className={`icon-button${portfolio.isFetching ? " refreshing" : ""}`} type="button" aria-label="Refresh wallet balances" title="Refresh wallet balances" onClick={() => queryClient.invalidateQueries({ queryKey: ["wallet-balances", settings.apiBase, chain.account] })}>↻</button></div>
          <p className="wallet-balance-note">Wallet funds pay gas or can be deposited. Vault available funds can trade; reserved funds back open maker orders.</p>
          {portfolio.isPending && <p className="wallet-balance-state">Reading on-chain balances...</p>}
          {portfolio.error instanceof Error && <p className="wallet-balance-state error">Balance update failed: {portfolio.error.message}</p>}
          {portfolio.data && <div className="wallet-assets-list">{portfolio.data.assets.map((asset) => <div className="wallet-asset-row" key={asset.asset}>
            <div className="wallet-asset-identity"><i>{tokenMark(asset.symbol)}</i><span><strong>{asset.symbol}{asset.gasAsset && <small>Gas</small>}</strong><small>{shortAddress(asset.asset)}</small></span></div>
            <div className="wallet-asset-values"><div><span>Wallet</span><strong>{formatUnits(asset.wallet, asset.decimals)}</strong></div><div><span>Vault available</span><strong>{formatUnits(asset.vaultAvailable, asset.decimals)}</strong></div><div><span>Vault reserved</span><strong>{formatUnits(asset.vaultReserved, asset.decimals)}</strong></div></div>
          </div>)}</div>}
        </section>}
        {!chain.connected && <div className="wallet-method-tabs" role="tablist" aria-label="Wallet sign-in method">
          <button role="tab" aria-selected={method === "extension"} className={method === "extension" ? "active" : ""} type="button" onClick={() => setMethod("extension")}><strong>Wallet extension</strong><span>Petra, Nightly and compatible wallets</span></button>
          <button role="tab" aria-selected={method === "web"} className={method === "web" ? "active" : ""} type="button" onClick={() => setMethod("web")}><strong>Web Wallet</strong><span>Use an Ed25519 test private key</span></button>
        </div>}
        {!chain.connected && method === "extension" && (
          <>
            <div className="wallet-section">
              <span>Available</span>
              <div className="wallet-list">
                {adapter.wallets.map((wallet) => (
                  <button className="wallet-option" type="button" key={wallet.name} onClick={() => adapter.connect(wallet.name)}>
                    {wallet.icon ? <img src={wallet.icon} alt="" /> : <span className="wallet-icon-fallback">{wallet.name[0]}</span>}
                    <strong>{wallet.name}</strong><span>Connect</span>
                  </button>
                ))}
              </div>
              {adapter.wallets.length === 0 && <p className="wallet-empty">No compatible wallet detected</p>}
            </div>
            <div className="wallet-section">
              <span>More wallets</span>
              <div className="wallet-list">
                {adapter.notDetectedWallets.map((wallet) => (
                  <a className="wallet-option" href={wallet.url} target="_blank" rel="noreferrer" key={wallet.name}>
                    {wallet.icon ? <img src={wallet.icon} alt="" /> : <span className="wallet-icon-fallback">{wallet.name[0]}</span>}
                    <strong>{wallet.name}</strong><span>Install</span>
                  </a>
                ))}
              </div>
            </div>
          </>
        )}
        {!chain.connected && method === "web" && <form className="web-wallet-login" onSubmit={activateWebWallet}>
          <div className="web-wallet-login-intro">
            <div><span className="web-wallet-mark">WW</span><span><strong>Web Wallet</strong><small>No extension required · {settings.network} network</small></span></div>
            <p>Enter a disposable test key to sign transactions directly from this browser.</p>
          </div>
          <div className="security-warning"><strong>Testing accounts only</strong><span>The private key is stored unencrypted in this browser. Never use an account that holds valuable assets.</span></div>
          <label className="field" htmlFor="wallet-web-private-key"><span>Ed25519 private key</span><div className="password-field"><input id="wallet-web-private-key" aria-label="Ed25519 private key" autoComplete="off" type={showPrivateKey ? "text" : "password"} value={web.privateKey} onChange={(event) => setWeb({ ...web, privateKey: event.target.value })} placeholder="0x..." /><button type="button" onClick={() => setShowPrivateKey((value) => !value)}>{showPrivateKey ? "Hide" : "Show"}</button></div><small>Used locally to derive and sign with your Aptos test account.</small></label>
          <details className="web-wallet-advanced">
            <summary>Advanced RPC settings</summary>
            <div>
              <label className="field"><span>Web Wallet RPC URL</span><input type="url" value={web.rpcUrl} onChange={(event) => setWeb({ ...web, rpcUrl: event.target.value })} placeholder="https://api.devnet.aptoslabs.com/v1" /></label>
              <label className="field"><span>RPC API key (optional)</span><input autoComplete="off" type="password" value={web.rpcApiKey} onChange={(event) => setWeb({ ...web, rpcApiKey: event.target.value })} /></label>
            </div>
          </details>
          {message && <p className={`wallet-login-message${/unable|must|error|failed|invalid/i.test(message) ? " error" : ""}`}>{message}</p>}
          <button className="button primary submit-button" type="submit" disabled={activating || !web.privateKey.trim()}>{activating ? "Verifying..." : "Activate Web Wallet"}</button>
        </form>}
      </div>
    </Modal>
  );
}
