import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { DashboardWindow } from "../types";

const live = { refetchInterval: 5_000, refetchIntervalInBackground: false, retry: 1 } as const;

export function useMarkets(apiBase: string) {
  return useQuery({ queryKey: ["markets", apiBase], queryFn: () => api.markets(apiBase), staleTime: 30_000, refetchInterval: 30_000 });
}

export function useDashboard(apiBase: string, window: DashboardWindow) {
  return useQuery({
    queryKey: ["dashboard", apiBase, window],
    queryFn: () => api.dashboard(apiBase, window),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });
}

export function useMarketStatus(apiBase: string, marketId: string) {
  return useQuery({ queryKey: ["market-status", apiBase, marketId], queryFn: () => api.status(apiBase, marketId), enabled: Boolean(marketId), ...live });
}

export function useDepth(apiBase: string, marketId: string) {
  return useQuery({ queryKey: ["depth", apiBase, marketId], queryFn: () => api.depth(apiBase, marketId), enabled: Boolean(marketId), ...live });
}

export function useTrades(apiBase: string, marketId: string) {
  return useQuery({ queryKey: ["trades", apiBase, marketId], queryFn: () => api.trades(apiBase, marketId), enabled: Boolean(marketId), ...live });
}

export function useCandles(apiBase: string, marketId: string, interval: string) {
  return useQuery({ queryKey: ["candles", apiBase, marketId, interval], queryFn: () => api.candles(apiBase, marketId, interval), enabled: Boolean(marketId), refetchInterval: 10_000, retry: 1 });
}

export function useOrders(apiBase: string, marketId: string, owner: string | null) {
  return useQuery({
    queryKey: ["orders", apiBase, marketId, owner],
    queryFn: () => api.orders(apiBase, marketId, owner!),
    enabled: Boolean(marketId && owner),
    ...live,
  });
}

export function useVaultBalance(apiBase: string, owner: string | null, asset: string, enabled = true) {
  return useQuery({
    queryKey: ["vault-balance", apiBase, owner, asset],
    queryFn: () => api.vaultBalance(apiBase, owner!, asset),
    enabled: Boolean(enabled && owner && asset),
    ...live,
  });
}

export function useWalletBalances(apiBase: string, owner: string | null, enabled = true) {
  return useQuery({
    queryKey: ["wallet-balances", apiBase, owner],
    queryFn: () => api.walletBalances(apiBase, owner!),
    enabled: Boolean(enabled && owner),
    ...live,
  });
}

export function useQuote(apiBase: string, marketId: string, params: URLSearchParams | null, exactOut = false) {
  return useQuery({
    queryKey: ["quote", apiBase, marketId, exactOut, params?.toString()],
    queryFn: () => api.quote(apiBase, marketId, params!, exactOut),
    enabled: Boolean(marketId && params),
    placeholderData: keepPreviousData,
    staleTime: 1_500,
    retry: false,
  });
}
