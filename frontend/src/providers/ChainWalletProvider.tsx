import { Aptos, AptosConfig, Network } from "@aptos-labs/ts-sdk";
import { useWallet, type InputTransactionData } from "@aptos-labs/wallet-adapter-react";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import {
  createWebWalletSession,
  submitWebWalletEntry,
  verifyWebWalletSession,
} from "../../web-wallet.mjs";
import { entryTransaction } from "../../wallet-utils.mjs";
import {
  loadWebWalletSettings,
  saveWebWalletSettings,
  type WebWalletSettings,
} from "../lib/settings";
import type { NetworkName } from "../types";
import type { TransactionResult } from "../types";
import { useConfig } from "./ConfigProvider";

interface WebWalletActivation {
  network: NetworkName;
  rpcUrl: string;
  rpcApiKey: string;
  privateKey: string;
}

interface ChainWalletValue {
  account: string | null;
  connected: boolean;
  mode: "extension" | "web";
  name: string | null;
  activateWebWallet: (settings: WebWalletActivation) => Promise<{ address: string; chainId: number }>;
  signOut: () => Promise<void>;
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
  const [webSettings, setWebSettings] = useState(loadWebWalletSettings);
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

  async function activateWebWallet(input: WebWalletActivation) {
    const session = createWebWalletSession(input);
    const verified = await verifyWebWalletSession(session, input.network);
    const next: WebWalletSettings = {
      enabled: true,
      rpcUrl: input.rpcUrl.trim().replace(/\/$/, ""),
      rpcApiKey: input.rpcApiKey.trim(),
      privateKey: input.privateKey.trim(),
      chainId: verified.chainId,
      address: verified.address,
    };
    if (adapter.connected) await adapter.disconnect();
    saveWebWalletSettings(next);
    setWebSettings(next);
    setWebSession(session);
    return verified;
  }

  async function signOut() {
    if (mode === "web") {
      const next: WebWalletSettings = {
        enabled: false,
        rpcUrl: webSettings.rpcUrl,
        rpcApiKey: "",
        privateKey: "",
        chainId: null,
        address: "",
      };
      saveWebWalletSettings(next);
      setWebSettings(next);
      setWebSession(null);
      return;
    }
    await adapter.disconnect();
  }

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
      activateWebWallet,
      signOut,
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
