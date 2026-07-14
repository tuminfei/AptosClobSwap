import { Aptos, AptosConfig, Network } from "@aptos-labs/ts-sdk";
import { useWallet, type InputTransactionData } from "@aptos-labs/wallet-adapter-react";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { createWebWalletSession, submitWebWalletEntry } from "../../web-wallet.mjs";
import { entryTransaction } from "../../wallet-utils.mjs";
import { loadWebWalletSettings } from "../lib/settings";
import type { TransactionResult } from "../types";
import { useConfig } from "./ConfigProvider";

interface ChainWalletValue {
  account: string | null;
  connected: boolean;
  mode: "extension" | "web";
  name: string | null;
  submitEntry: (moduleName: string, functionName: string, args: unknown[]) => Promise<TransactionResult>;
}

const ChainWalletContext = createContext<ChainWalletValue | null>(null);

const sdkNetworks: Record<string, Network> = {
  devnet: Network.DEVNET,
  testnet: Network.TESTNET,
  mainnet: Network.MAINNET,
  local: Network.LOCAL,
};

export function ChainWalletProvider({ children }: { children: ReactNode }) {
  const adapter = useWallet();
  const { deployment, settings } = useConfig();
  const [webSettings] = useState(loadWebWalletSettings);
  const [webSession, setWebSession] = useState<any>(null);

  useEffect(() => {
    if (!webSettings.enabled || !webSettings.privateKey || !webSettings.rpcUrl) {
      setWebSession(null);
      return;
    }
    try {
      setWebSession(createWebWalletSession({
        network: settings.network,
        rpcUrl: webSettings.rpcUrl,
        rpcApiKey: webSettings.rpcApiKey,
        privateKey: webSettings.privateKey,
      }));
    } catch {
      setWebSession(null);
    }
  }, [settings.network, webSettings.enabled, webSettings.privateKey, webSettings.rpcApiKey, webSettings.rpcUrl]);

  const extensionAccount = adapter.account?.address?.toString() ?? null;
  const account = webSettings.enabled ? webSession?.address ?? null : extensionAccount;
  const mode = webSettings.enabled ? "web" : "extension";

  async function submitEntry(moduleName: string, functionName: string, args: unknown[]) {
    if (!settings.moduleAddress) throw new Error("Set the published module address");
    const input = entryTransaction(settings.moduleAddress, functionName, args, moduleName) as InputTransactionData;
    if (mode === "web") {
      if (!webSession) throw new Error("Complete and verify Web Wallet settings");
      return submitWebWalletEntry(webSession, input) as Promise<TransactionResult>;
    }
    if (!adapter.connected || !extensionAccount) throw new Error("Connect an Aptos wallet first");
    const pending = await adapter.signAndSubmitTransaction(input);
    const hash = (pending as { hash?: string }).hash;
    let committed: Record<string, unknown> | undefined;
    if (hash) {
      const client = new Aptos(new AptosConfig({
        network: sdkNetworks[settings.network] ?? Network.DEVNET,
        fullnode: deployment.restUrl || undefined,
      }));
      committed = await client.waitForTransaction({ transactionHash: hash, options: { checkSuccess: true } }) as unknown as Record<string, unknown>;
    }
    return { ...(pending as object), hash, committed };
  }

  return (
    <ChainWalletContext value={{
      account,
      connected: mode === "web" ? Boolean(webSession) : adapter.connected,
      mode,
      name: mode === "web" ? "Web Wallet" : adapter.wallet?.name ?? null,
      submitEntry,
    }}>
      {children}
    </ChainWalletContext>
  );
}

export function useChainWallet() {
  const context = use(ChainWalletContext);
  if (!context) throw new Error("ChainWalletProvider is missing");
  return context;
}
