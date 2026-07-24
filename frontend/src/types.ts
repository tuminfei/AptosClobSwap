export type NetworkName = "testnet" | "devnet" | "mainnet" | "local";

export interface DeploymentConfig {
  configured: boolean;
  network: NetworkName;
  moduleAddress: string;
  restUrl: string;
  faucetUrl?: string;
  chainId?: number;
  aptFaucetAmount?: string;
  assets?: Record<string, unknown> | null;
}

export interface Market {
  id: string;
  baseAsset: string;
  quoteAsset: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseDecimals: number;
  quoteDecimals: number;
  priceScale: string;
  sizeScale: string;
  tickSize: string;
  lotSize: string;
  feeBps: string;
  enabled: boolean;
}

export interface DepthLevel { price: string; size: string }
export interface DepthResponse {
  ledgerVersion: string;
  marketId: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface BookSelection extends DepthLevel {
  side: "asks" | "bids";
  requestId: number;
}

export interface Trade {
  timestamp: string;
  side: "buy" | "sell";
  price: string;
  baseAmount: string;
  quoteAmount?: string;
}

export interface TradesResponse {
  ledgerVersion: string;
  marketId: string;
  trades: Trade[];
}

export type DashboardWindow = "24h" | "7d" | "all";

export interface DashboardMarket extends Market {
  tradeCount: number;
  retainedTradeCount: number;
  buyCount: number;
  sellCount: number;
  traderCount: number;
  baseVolume: string;
  quoteVolume: string;
  lastPrice: string | null;
  highPrice: string | null;
  lowPrice: string | null;
  changeBps: string;
  lastTradeAt: string | null;
  bestBid: string | null;
  bestAsk: string | null;
  spreadBps: string | null;
  bidDepth: string;
  askDepth: string;
  bidLevels: number;
  askLevels: number;
  openOrderCount: number;
  makerCount: number;
}

export interface DashboardTrade extends Trade {
  marketId: string;
  baseSymbol: string;
  quoteSymbol: string;
  user: string | null;
  hash: string | null;
}

export interface DashboardResponse {
  ledgerVersion: string;
  generatedAt: string;
  window: DashboardWindow;
  windowStart: string | null;
  summary: {
    marketCount: number;
    enabledMarketCount: number;
    activeMarketCount: number;
    liquidMarketCount: number;
    totalTrades: number;
    buyTrades: number;
    sellTrades: number;
    openOrders: number;
    makerCount: number;
    traderCount: number;
  };
  markets: DashboardMarket[];
  recentTrades: DashboardTrade[];
}

export interface OpenOrder {
  orderId: string;
  marketId: string;
  owner: string;
  isBid: boolean;
  price: string;
  originalSize: string;
  size: string;
  clientOrderId: string | null;
  version?: string;
  locallyConfirmed?: boolean;
}

export interface OrdersResponse {
  ledgerVersion: string;
  marketId: string;
  owner: string;
  orders: OpenOrder[];
}

export interface Candle {
  startTime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  baseVolume: string;
  quoteVolume: string;
  tradeCount: number;
}

export interface CandlesResponse {
  ledgerVersion: string;
  marketId: string;
  interval: string;
  candles: Candle[];
}

export interface QuoteFill {
  baseSize: string;
  grossQuote: string;
}

export interface QuoteResponse {
  marketId: string;
  amountOut: string;
  amountInUsed: string;
  feeAmount: string;
  fillCount: number;
  worstPrice: string;
  fills: QuoteFill[];
}

export interface VaultBalanceResponse {
  owner: string;
  asset: string;
  available: string;
  reserved: string;
}

export interface WalletAssetBalance {
  asset: string;
  symbol: string;
  decimals: number;
  gasAsset: boolean;
  wallet: string;
  vaultAvailable: string;
  vaultReserved: string;
}

export interface WalletPortfolioResponse {
  owner: string;
  generatedAt: string;
  assets: WalletAssetBalance[];
}

export interface EntryData {
  function: `${string}::${string}::${string}`;
  typeArguments: string[];
  functionArguments: unknown[];
}

export interface TransactionResult {
  hash?: string;
  transactionHash?: string;
  committed?: Record<string, unknown>;
}

export type ModalName = "wallet" | "settings" | "fund" | "launch" | "faucet" | null;
