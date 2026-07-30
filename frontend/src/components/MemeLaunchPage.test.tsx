import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MemeCandlesResponse,
  MemeCurveQuote,
  MemeLaunch,
  MemeLaunchListResponse,
  MemeMarketStatsResponse,
  MemeTemplate,
  MemeTradesResponse,
  WalletPortfolioResponse,
} from "../types";
import { createTestQueryClient, renderWithQuery } from "../test/render";
import { MemeLaunchPage } from "./MemeLaunchPage";

const wallet = vi.hoisted(() => ({
  account: "0x1234",
  connected: true,
  mode: "web" as const,
  name: "Web Wallet",
  submitEntry: vi.fn(),
}));
const setStatus = vi.hoisted(() => vi.fn());

vi.mock("../providers/ChainWalletProvider", () => ({
  useChainWallet: () => wallet,
}));
vi.mock("../providers/StatusProvider", () => ({
  useStatus: () => ({ message: "", kind: "idle", setStatus }),
}));
vi.mock("klinecharts", () => ({
  init: () => ({
    createIndicator: vi.fn(),
    setPriceVolumePrecision: vi.fn(),
    applyNewData: vi.fn(),
    resize: vi.fn(),
    scrollToRealTime: vi.fn(),
  }),
  dispose: vi.fn(),
}));

const launch: MemeLaunch = {
  launchId: "0",
  version: "2",
  templateId: "0",
  launchAddress: "0x100",
  creator: "0xcafe",
  metadataAddress: "0xbeef",
  name: "Move Fast",
  symbol: "FAST",
  iconUri: "",
  projectUri: "https://example.com",
  decimals: 8,
  statusCode: "1",
  status: "curve_active",
  buyPauseReason: "0",
  createdAtSecs: "1700000000",
  fixedSupply: "100000000000000",
  curveTokenReserve: "75000000000000",
  realAptReserve: "250000000",
  virtualAptReserve: "50000000",
  graduationAptThreshold: "500000000",
  curveFeeBps: "100",
  creatorFeeShareBps: "2000",
  protocolFeeBalance: "800000",
  creatorFeeBalance: "200000",
  marketId: null,
  progress: {
    realAptReserve: "250000000",
    graduationAptThreshold: "500000000",
    remainingApt: "250000000",
    progressBps: "5000",
    graduated: false,
  },
  graduation: null,
};

const list: MemeLaunchListResponse = {
  launchCount: "1",
  offset: 0,
  limit: 100,
  launches: [launch],
};

const trades: MemeTradesResponse = {
  ledgerVersion: "55",
  launchId: "0",
  trades: [{
    version: "54",
    eventIndex: 2,
    hash: "0xabc",
    timestamp: "1700000000000000",
    launchId: "0",
    metadataAddress: launch.metadataAddress,
    trader: "0xb0b",
    side: "buy",
    amountIn: "100000000",
    amountOut: "10000000000",
    feeAmount: "1000000",
    tokenReserveAfter: launch.curveTokenReserve,
    realAptReserveAfter: launch.realAptReserve,
    virtualAptReserve: launch.virtualAptReserve,
  }],
};

const candles: MemeCandlesResponse = {
  ledgerVersion: "55",
  launchId: "0",
  interval: "5m",
  priceDecimals: 8,
  tokenDecimals: 8,
  candles: [{
    startTime: "1700000000000",
    endTime: "1700000300000",
    open: "1000000",
    high: "1100000",
    low: "900000",
    close: "1000000",
    baseVolume: "10000000000",
    quoteVolume: "100000000",
    tradeCount: 1,
  }],
};

const marketStats: MemeMarketStatsResponse = {
  ledgerVersion: "55",
  generatedAt: "2026-07-28T00:00:00.000Z",
  launchId: "0",
  priceDecimals: 8,
  currentPriceOctas: "1000000",
  priceSource: "last_trade",
  fullyDilutedValueOctas: "1000000000000",
  circulatingSupply: "25000000000000",
  soldBps: "2500",
  allTime: {
    aptVolume: "100000000",
    tokenVolume: "10000000000",
    tradeCount: 1,
    traderCount: 1,
  },
  periods: Object.fromEntries(["5m", "1h", "4h", "24h"].map((window) => [window, {
    changeBps: "250",
    highPriceOctas: "1100000",
    lowPriceOctas: "900000",
    aptVolume: "100000000",
    tokenVolume: "10000000000",
    tradeCount: 1,
    buyCount: 1,
    sellCount: 0,
    traderCount: 1,
    buyerCount: 1,
    sellerCount: 0,
  }])) as MemeMarketStatsResponse["periods"],
  lastTradeAt: "1700000000000",
};

const quote: MemeCurveQuote = {
  launchId: "0",
  side: "buy",
  amountIn: "100000000",
  amountOut: "10000000000",
  inputAsset: "APT",
  outputAsset: "MEME",
  netAmountIn: "99000000",
  grossAmountOut: null,
  totalFee: "1000000",
  protocolFee: "800000",
  creatorFee: "200000",
};

const balances: WalletPortfolioResponse = {
  owner: wallet.account,
  generatedAt: "1700000000000",
  assets: [{
    asset: "0xa",
    symbol: "APT",
    decimals: 8,
    gasAsset: true,
    wallet: "200000000",
    vaultAvailable: "0",
    vaultReserved: "0",
  }, {
    asset: launch.metadataAddress,
    symbol: launch.symbol,
    decimals: launch.decimals,
    gasAsset: false,
    wallet: "50000000000",
    vaultAvailable: "0",
    vaultReserved: "0",
  }],
};

const template: MemeTemplate = {
  templateId: "0",
  enabled: true,
  fixedSupply: launch.fixedSupply,
  decimals: launch.decimals,
  virtualAptReserve: launch.virtualAptReserve,
  graduationAptThreshold: launch.graduationAptThreshold,
  curveFeeBps: launch.curveFeeBps,
  creatorFeeShareBps: launch.creatorFeeShareBps,
  graduation: {
    priceScale: "100000000",
    sizeScale: "100000000",
    tickSize: "100",
    lotSize: "1000",
    takerFeeBps: "30",
    liquidityBps: "8000",
    orderStepBps: "100",
    orderCountPerSide: "4",
  },
};

function renderPage() {
  const client = createTestQueryClient();
  client.setQueryData(["memes", "http://api", null], list);
  client.setQueryData(["meme", "http://api", "0"], launch);
  client.setQueryData(["meme-trades", "http://api", "0"], trades);
  client.setQueryData(["meme-candles", "http://api", "0", "5m"], candles);
  client.setQueryData(["meme-market-stats", "http://api", "0"], marketStats);
  client.setQueryData(["meme-quote", "http://api", "0", "buy", "100000000"], quote);
  client.setQueryData(["wallet-balances", "http://api", wallet.account], balances);
  client.setQueryData(["meme-template", "http://api", "0"], template);
  const onOpenMarket = vi.fn();
  renderWithQuery(<MemeLaunchPage apiBase="http://api" onOpenMarket={onOpenMarket} />, client);
  return { client, onOpenMarket };
}

describe("MemeLaunchPage", () => {
  beforeEach(() => {
    wallet.submitEntry.mockReset();
    wallet.submitEntry.mockResolvedValue({ hash: "0x1" });
    setStatus.mockReset();
  });

  it("shows launch lifecycle, curve progress, trades, and a live minimum receive", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole("heading", { name: /Meme launchpad/i })).toBeVisible();
    await waitFor(() => expect(screen.getByRole("heading", { name: /Move Fast/ })).toBeVisible());
    expect(screen.getByRole("list", { name: "Launch lifecycle" })).toBeVisible();
    expect(screen.getByRole("img", { name: "FAST and APT curve candlestick chart" })).toBeVisible();
    expect(screen.getByText("24h volume").nextElementSibling).toHaveTextContent("1 APT");
    expect(screen.getByText("Unique traders").nextElementSibling).toHaveTextContent("1");
    expect(screen.getByRole("heading", { name: "Market information" })).toBeVisible();
    expect(screen.getByText("Live curves").nextElementSibling).toHaveTextContent("1");
    expect(screen.getByText("APT on curves").nextElementSibling).toHaveTextContent("2.5");
    expect(screen.getAllByText("50.00%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("1 APT").length).toBeGreaterThan(0);
    expect(screen.getAllByText("100 FAST").length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText("Pay amount"), "1");
    await waitFor(() => expect(screen.getByText("99")).toBeVisible());
    expect(screen.getByText("Balance 2")).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy FAST" })).toBeEnabled();
  });

  it("prevents signing when the wallet balance is insufficient", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Pay amount"), "3");
    expect(await screen.findByText("Insufficient APT wallet balance.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy FAST" })).toBeDisabled();
    expect(wallet.submitEntry).not.toHaveBeenCalled();
  });

  it("builds the create_meme entry payload through the active wallet", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Create meme" }));
    expect(screen.getByText("5 APT")).toBeVisible();
    expect(screen.getByText("8 orders")).toBeVisible();
    await user.type(screen.getByLabelText("Name"), "New Meme");
    await user.type(screen.getByLabelText("Symbol"), "new");
    await user.click(screen.getByRole("button", { name: "Create Meme" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "meme_launchpad",
      "create_meme",
      ["0", "New Meme", "NEW", "", ""],
    ));
  });

  it("opens the linked CLOB market after graduation", async () => {
    const graduated = {
      ...launch,
      status: "clob_active" as const,
      statusCode: "4",
      marketId: "7",
      progress: { ...launch.progress, progressBps: "10000", graduated: true },
      graduation: {
        marketId: "7",
        anchorPrice: "100",
        aptLiquidity: "500000000",
        tokenLiquidity: "75000000000000",
        initialOrderCount: "8",
        liquidityLocked: true,
      },
    };
    const client = createTestQueryClient();
    client.setQueryData(["memes", "http://api", null], { ...list, launches: [graduated] });
    client.setQueryData(["meme", "http://api", "0"], graduated);
    client.setQueryData(["meme-trades", "http://api", "0"], trades);
    client.setQueryData(["meme-candles", "http://api", "0", "5m"], candles);
    client.setQueryData(["meme-market-stats", "http://api", "0"], marketStats);
    client.setQueryData(["meme-template", "http://api", "0"], template);
    const onOpenMarket = vi.fn();
    renderWithQuery(<MemeLaunchPage apiBase="http://api" onOpenMarket={onOpenMarket} />, client);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Open CLOB" }));
    expect(onOpenMarket).toHaveBeenCalledWith("7");
    expect(screen.getByRole("heading", { name: "Trade on the order book" })).toBeVisible();
    expect(screen.queryByLabelText("Pay amount")).not.toBeInTheDocument();
  });
});
