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
