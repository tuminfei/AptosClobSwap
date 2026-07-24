import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { market, secondMarket } from "../test/fixtures";
import { MarketList } from "./MarketList";

describe("MarketList", () => {
  it("filters markets without losing the selected market callback", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<MarketList
      markets={[market, secondMarket]}
      marketId={market.id}
      depth={{ ledgerVersion: "90", marketId: market.id, bids: [{ price: "22000000000", size: "1000000" }], asks: [{ price: "23000000000", size: "2000000" }] }}
      onSelect={onSelect}
    />);

    expect(screen.getByRole("button", { name: /BBB \/ APT/i })).toHaveTextContent("2.2 / 2.3");
    await user.type(screen.getByRole("searchbox", { name: "Search markets" }), "ccc");

    expect(screen.queryByRole("button", { name: /BBB \/ APT/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /CCC \/ APT/i }));
    expect(onSelect).toHaveBeenCalledWith(secondMarket.id);
  });

  it("shows an explicit empty state for an unmatched search", async () => {
    const user = userEvent.setup();
    render(<MarketList markets={[market]} marketId={market.id} onSelect={vi.fn()} />);

    await user.type(screen.getByRole("searchbox", { name: "Search markets" }), "missing");
    expect(screen.getByText("No matching pairs")).toBeVisible();
  });
});
