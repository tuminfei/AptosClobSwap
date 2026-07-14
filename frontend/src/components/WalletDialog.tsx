import { useWallet } from "@aptos-labs/wallet-adapter-react";
import { useChainWallet } from "../providers/ChainWalletProvider";
import { Modal, DialogHeading } from "./Modal";

export function WalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const adapter = useWallet();
  const chain = useChainWallet();

  return (
    <Modal open={open} onClose={onClose}>
      <div className="dialog-content">
        <DialogHeading title="Wallet" description={chain.mode === "web" ? "Web Wallet is active in Settings" : "Choose an Aptos wallet"} onClose={onClose} />
        {chain.connected && (
          <div className="connected-wallet">
            <div><strong>{chain.name}</strong><span>{chain.account}</span></div>
            {chain.mode === "extension" && <button className="button danger" type="button" onClick={() => adapter.disconnect()}>Disconnect</button>}
          </div>
        )}
        {chain.mode === "extension" && (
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
      </div>
    </Modal>
  );
}
