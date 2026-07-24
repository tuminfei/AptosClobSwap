import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { market } from "../test/fixtures";
import type { DepthResponse } from "../types";
import { OrderBook } from "./OrderBook";

const depth: DepthResponse = {
  ledgerVersion: "44",
  marketId: market.id,
  asks: [{ price: "22000000000", size: "1000000" }],
  bids: [{ price: "21000000000", size: "2000000" }],
};

describe("OrderBook", () => {
  it("shows level status and uses a clicked ask to prepare an order", async () => {
    const user = userEvent.setup();
    const onSelectLevel = vi.fn();
    render(<OrderBook market={market} depth={depth} fetching={false} onRefresh={vi.fn()} onSelectLevel={onSelectLevel} />);

    expect(screen.getByText("2 levels · Ledger 44")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Use ask price 2.2, size 1" }));
    expect(onSelectLevel).toHaveBeenCalledWith(depth.asks[0], "asks");
  });

  it("explains an empty or syncing side instead of leaving a blank panel", () => {
    render(<OrderBook
      market={market}
      depth={{ ...depth, asks: [], bids: [] }}
      fetching={false}
      onRefresh={vi.fn()}
      onSelectLevel={vi.fn()}
    />);

    expect(screen.getByText("No open asks")).toBeVisible();
    expect(screen.getByText("No open bids")).toBeVisible();
    expect(screen.getAllByText("New limit orders will appear here")).toHaveLength(2);
  });
});
