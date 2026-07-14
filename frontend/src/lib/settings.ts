import type { DeploymentConfig, NetworkName } from "../types";

const APP_SETTINGS_KEY = "aptos-clob-swap-settings";
export const WEB_WALLET_STORAGE_KEY = "aptos-clob-swap-web-wallet";

export interface AppSettings {
  apiBase: string;
  moduleAddress: string;
  network: NetworkName;
  marketId: string;
}

export interface WebWalletSettings {
  enabled: boolean;
  rpcUrl: string;
  rpcApiKey: string;
  privateKey: string;
  chainId: number | null;
  address: string;
}

export function loadAppSettings(): Partial<AppSettings> {
  try {
    return JSON.parse(localStorage.getItem(APP_SETTINGS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function saveAppSettings(settings: AppSettings) {
  localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(settings));
}

export function loadWebWalletSettings(): WebWalletSettings {
  try {
    const value = JSON.parse(localStorage.getItem(WEB_WALLET_STORAGE_KEY) ?? "{}");
    return {
      enabled: value.enabled === true,
      rpcUrl: String(value.rpcUrl ?? ""),
      rpcApiKey: String(value.rpcApiKey ?? ""),
      privateKey: String(value.privateKey ?? ""),
      chainId: Number.isInteger(Number(value.chainId)) ? Number(value.chainId) : null,
      address: String(value.address ?? ""),
    };
  } catch {
    return { enabled: false, rpcUrl: "", rpcApiKey: "", privateKey: "", chainId: null, address: "" };
  }
}

export function saveWebWalletSettings(settings: WebWalletSettings) {
  localStorage.setItem(WEB_WALLET_STORAGE_KEY, JSON.stringify(settings));
}

export function mergeDeploymentSettings(
  deployment: DeploymentConfig,
  saved: Partial<AppSettings>,
): AppSettings {
  return {
    apiBase: saved.apiBase || window.location.origin,
    moduleAddress: saved.moduleAddress || deployment.moduleAddress || "",
    network: saved.network || deployment.network || "devnet",
    marketId: saved.marketId || "0",
  };
}
