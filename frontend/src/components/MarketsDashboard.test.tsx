import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DashboardResponse } from "../types";
import { market, secondMarket } from "../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../test/render";
import { MarketsDashboard } from "./MarketsDashboard";

const dashboard: DashboardResponse = {
  ledgerVersion: "505",
  generatedAt: "1700000000000",
  window: "24h",
  windowStart: "1699913600000",
  summary: {
    marketCount: 2,
    enabledMarketCount: 2,
    activeMarketCount: 1,
    liquidMarketCount: 1,
    totalTrades: 4,
    buyTrades: 3,
    sellTrades: 1,
    openOrders: 8,
    makerCount: 3,
    traderCount: 2,
  },
  markets: [{
    ...market,
    tradeCount: 4,
    retainedTradeCount: 7,
    buyCount: 3,
    sellCount: 1,
    traderCount: 2,
    baseVolume: "2500000",
    quoteVolume: "56000000000",
    lastPrice: "23000000000",
    highPrice: "24000000000",
    lowPrice: "22000000000",
    changeBps: "455",
    lastTradeAt: "1700000000000000",
    bestBid: "22900000000",
    bestAsk: "23100000000",
    spreadBps: "86",
    bidDepth: "5000000",
    askDepth: "4000000",
    bidLevels: 5,
    askLevels: 4,
    openOrderCount: 8,
    makerCount: 3,
  }, {
    ...secondMarket,
    tradeCount: 0,
    retainedTradeCount: 0,
    buyCount: 0,
    sellCount: 0,
    traderCount: 0,
    baseVolume: "0",
    quoteVolume: "0",
    lastPrice: null,
    highPrice: null,
    lowPrice: null,
    changeBps: "0",
    lastTradeAt: null,
    bestBid: null,
    bestAsk: null,
    spreadBps: null,
    bidDepth: "0",
    askDepth: "0",
    bidLevels: 0,
    askLevels: 0,
    openOrderCount: 0,
    makerCount: 0,
  }],
  recentTrades: [{
    marketId: market.id,
    baseSymbol: market.baseSymbol,
    quoteSymbol: market.quoteSymbol,
    timestamp: "1700000000000000",
    side: "buy",
    price: "23000000000",
    baseAmount: "1000000",
    quoteAmount: "23000000000",
    user: "0x1234567890abcdef",
    hash: "0xabc",
  }],
};

describe("MarketsDashboard", () => {
  it("summarizes all markets and opens the selected trading pair", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    const onSelectMarket = vi.fn();
    client.setQueryData(["dashboard", "http://api", "24h"], dashboard);

    renderWithQuery(<MarketsDashboard apiBase="http://api" onSelectMarket={onSelectMarket} />, client);

    expect(screen.getByRole("heading", { name: "All markets dashboard" })).toBeVisible();
    expect(screen.getByText("3 buys · 1 sells")).toBeVisible();
    expect(screen.getByText("75% / 25%")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open BBB / APT market" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Open CCC / APT market" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open CCC / APT market" }));
    expect(onSelectMarket).toHaveBeenCalledWith(secondMarket.id);
  });

  it("requests a new aggregate when the activity window changes", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ...dashboard, window: "7d" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<MarketsDashboard apiBase="http://api" onSelectMarket={vi.fn()} />);
    await user.click(screen.getByRole("tab", { name: "7D" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "http://api/v1/dashboard?window=7d",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    expect(screen.getByRole("tab", { name: "7D" })).toHaveAttribute("aria-selected", "true");
  });
});
