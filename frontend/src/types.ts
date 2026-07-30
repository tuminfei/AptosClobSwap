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

export type MemeStatus =
  | "created"
  | "curve_active"
  | "buy_paused"
  | "graduating"
  | "clob_active"
  | "cancelled"
  | "emergency_paused";

export interface MemeGraduationProgress {
  realAptReserve: string;
  graduationAptThreshold: string;
  remainingApt: string;
  progressBps: string;
  graduated: boolean;
}

export interface MemeGraduation {
  marketId: string;
  anchorPrice: string;
  aptLiquidity: string;
  tokenLiquidity: string;
  initialOrderCount: string;
  liquidityLocked: boolean;
}

export interface MemeLaunch {
  launchId: string;
  version: string;
  templateId: string;
  launchAddress: string;
  creator: string;
  metadataAddress: string;
  name: string;
  symbol: string;
  iconUri: string;
  projectUri: string;
  decimals: number;
  statusCode: string;
  status: MemeStatus;
  buyPauseReason: string;
  createdAtSecs: string;
  fixedSupply: string;
  curveTokenReserve: string;
  realAptReserve: string;
  virtualAptReserve: string;
  graduationAptThreshold: string;
  curveFeeBps: string;
  creatorFeeShareBps: string;
  protocolFeeBalance: string;
  creatorFeeBalance: string;
  marketId: string | null;
  progress: MemeGraduationProgress;
  graduation: MemeGraduation | null;
}

export interface MemeLaunchListResponse {
  launchCount: string;
  offset: number;
  limit: number;
  launches: MemeLaunch[];
}

export interface MemeTemplate {
  templateId: string;
  enabled: boolean;
  fixedSupply: string;
  decimals: number;
  virtualAptReserve: string;
  graduationAptThreshold: string;
  curveFeeBps: string;
  creatorFeeShareBps: string;
  graduation: {
    priceScale: string;
    sizeScale: string;
    tickSize: string;
    lotSize: string;
    takerFeeBps: string;
    liquidityBps: string;
    orderStepBps: string;
    orderCountPerSide: string;
  };
}

export interface MemeCurveQuote {
  launchId: string;
  side: "buy" | "sell";
  amountIn: string;
  amountOut: string;
  inputAsset: "APT" | "MEME";
  outputAsset: "APT" | "MEME";
  netAmountIn: string | null;
  grossAmountOut: string | null;
  totalFee: string;
  protocolFee: string;
  creatorFee: string;
}

export interface MemeCurveTrade {
  version: string;
  eventIndex: number;
  hash: string | null;
  timestamp: string | null;
  launchId: string;
  metadataAddress: string;
  trader: string;
  side: "buy" | "sell";
  amountIn: string;
  amountOut: string;
  feeAmount: string;
  tokenReserveAfter: string;
  realAptReserveAfter: string;
  virtualAptReserve: string;
}

export interface MemeTradesResponse {
  ledgerVersion: string;
  launchId: string;
  trades: MemeCurveTrade[];
}

export interface MemeCandle extends Candle {
  endTime: string;
}

export interface MemeCandlesResponse {
  ledgerVersion: string;
  launchId: string;
  interval: string;
  priceDecimals: number;
  tokenDecimals: number;
  candles: MemeCandle[];
}

export interface MemeMarketPeriod {
  changeBps: string | null;
  highPriceOctas: string | null;
  lowPriceOctas: string | null;
  aptVolume: string;
  tokenVolume: string;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  traderCount: number;
  buyerCount: number;
  sellerCount: number;
}

export interface MemeMarketStatsResponse {
  ledgerVersion: string;
  generatedAt: string;
  launchId: string;
  priceDecimals: number;
  currentPriceOctas: string;
  priceSource: "last_trade" | "curve_spot";
  fullyDilutedValueOctas: string;
  circulatingSupply: string;
  soldBps: string;
  allTime: {
    aptVolume: string;
    tokenVolume: string;
    tradeCount: number;
    traderCount: number;
  };
  periods: Record<"5m" | "1h" | "4h" | "24h", MemeMarketPeriod>;
  lastTradeAt: string | null;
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
