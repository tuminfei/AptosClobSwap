import type {
  CandlesResponse,
  DashboardResponse,
  DashboardWindow,
  DeploymentConfig,
  DepthResponse,
  Market,
  MemeCurveQuote,
  MemeCandlesResponse,
  MemeLaunch,
  MemeLaunchListResponse,
  MemeStatus,
  MemeMarketStatsResponse,
  MemeTemplate,
  MemeTradesResponse,
  OrdersResponse,
  QuoteResponse,
  TradesResponse,
  VaultBalanceResponse,
  WalletPortfolioResponse,
} from "../types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) });
  const text = await response.text();
  let body: unknown = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
  if (!response.ok) {
    const error = body as { error?: { message?: string; code?: string }; message?: string };
    throw new ApiError(error.error?.message ?? error.message ?? text ?? `HTTP ${response.status}`, response.status, error.error?.code);
  }
  return body as T;
}

export const api = {
  config: (base = window.location.origin) => fetchJson<DeploymentConfig>(`${base}/v1/config`),
  fundApt: (base: string, address: string) => fetchJson<{ amount: string; transactionHashes: string[] }>(`${base}/v1/faucet/apt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  }),
  markets: (base: string) => fetchJson<{ markets: Market[] }>(`${base}/v1/markets`).then((body) => body.markets),
  dashboard: (base: string, window: DashboardWindow) => fetchJson<DashboardResponse>(`${base}/v1/dashboard?window=${window}`),
  factoryIds: (base: string) => fetchJson<{ tokenId: string; marketId: string }>(`${base}/v1/factory/next-ids`),
  status: (base: string, marketId: string) => fetchJson<{ enabled: boolean; ledgerVersion: string }>(`${base}/v1/markets/${marketId}/status`),
  depth: (base: string, marketId: string) => fetchJson<DepthResponse>(`${base}/v1/markets/${marketId}/depth?limit=12`),
  trades: (base: string, marketId: string) => fetchJson<TradesResponse>(`${base}/v1/markets/${marketId}/trades?limit=20`),
  candles: (base: string, marketId: string, interval: string) => fetchJson<CandlesResponse>(`${base}/v1/markets/${marketId}/candles?interval=${interval}&limit=120`),
  orders: (base: string, marketId: string, owner: string) => fetchJson<OrdersResponse>(`${base}/v1/markets/${marketId}/orders?owner=${encodeURIComponent(owner)}&limit=100`),
  vaultBalance: (base: string, owner: string, asset: string) => fetchJson<VaultBalanceResponse>(`${base}/v1/vault/balance?owner=${encodeURIComponent(owner)}&asset=${encodeURIComponent(asset)}`),
  walletBalances: (base: string, owner: string) => fetchJson<WalletPortfolioResponse>(`${base}/v1/wallet/balances?owner=${encodeURIComponent(owner)}`),
  quote: (base: string, marketId: string, params: URLSearchParams, exactOut = false) => fetchJson<QuoteResponse>(`${base}/v1/markets/${marketId}/quote${exactOut ? "/exact-out" : ""}?${params}`),
  memes: (base: string, status: MemeStatus | null = null) => {
    const params = new URLSearchParams({ limit: "100" });
    if (status) params.set("status", status);
    return fetchJson<MemeLaunchListResponse>(`${base}/v1/memes?${params}`);
  },
  memeTemplate: (base: string, templateId: string) =>
    fetchJson<MemeTemplate>(`${base}/v1/memes/templates/${templateId}`),
  meme: (base: string, launchId: string) => fetchJson<MemeLaunch>(`${base}/v1/memes/${launchId}`),
  memeQuote: (base: string, launchId: string, side: "buy" | "sell", amountIn: string) => {
    const params = new URLSearchParams({ side, amount_in: amountIn });
    return fetchJson<MemeCurveQuote>(`${base}/v1/memes/${launchId}/quote?${params}`);
  },
  memeTrades: (base: string, launchId: string) =>
    fetchJson<MemeTradesResponse>(`${base}/v1/memes/${launchId}/trades?limit=100`),
  memeCandles: (base: string, launchId: string, interval: string) =>
    fetchJson<MemeCandlesResponse>(`${base}/v1/memes/${launchId}/candles?interval=${interval}&limit=160`),
  memeMarketStats: (base: string, launchId: string) =>
    fetchJson<MemeMarketStatsResponse>(`${base}/v1/memes/${launchId}/market-stats`),
};
