import { Network } from "@aptos-labs/ts-sdk";
import { AptosWalletAdapterProvider } from "@aptos-labs/wallet-adapter-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import { App } from "./App";
import { api } from "./lib/api";
import { loadAppSettings } from "./lib/settings";
import { ChainWalletProvider } from "./providers/ChainWalletProvider";
import { ConfigProvider } from "./providers/ConfigProvider";
import { StatusProvider } from "./providers/StatusProvider";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 2_000, gcTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false, structuralSharing: true } } });
const networkMap = { devnet: Network.DEVNET, testnet: Network.TESTNET, mainnet: Network.MAINNET, local: Network.LOCAL };
const savedSettings = loadAppSettings();
const deployment = await api.config().catch(() => null);
const initialNetwork = networkMap[savedSettings.network ?? deployment?.network ?? "devnet"];

createRoot(document.getElementById("root")!).render(<StrictMode><AptosWalletAdapterProvider autoConnect dappConfig={{ network: initialNetwork }} disableTelemetry><QueryClientProvider client={queryClient}><ConfigProvider><StatusProvider><ChainWalletProvider><App /></ChainWalletProvider></StatusProvider></ConfigProvider></QueryClientProvider></AptosWalletAdapterProvider></StrictMode>);
