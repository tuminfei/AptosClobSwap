import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrdersResponse, TradesResponse } from "../types";
import { market, owner } from "../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../test/render";
import { MarketActivity } from "./MarketActivity";

const wallet = vi.hoisted(() => ({
  account: "0x1234" as string | null,
  connected: true,
  mode: "extension" as const,
  name: "Test Wallet" as string | null,
  submitEntry: vi.fn(),
}));
const setStatus = vi.hoisted(() => vi.fn());

vi.mock("../providers/ChainWalletProvider", () => ({ useChainWallet: () => wallet }));
vi.mock("../providers/StatusProvider", () => ({ useStatus: () => ({ message: "", kind: "idle", setStatus }) }));

describe("MarketActivity", () => {
  beforeEach(() => {
    wallet.submitEntry.mockReset();
    wallet.submitEntry.mockResolvedValue({ hash: "0xcancel" });
    setStatus.mockReset();
  });

  it("renders the active account order and cancels it by client ID", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    const orders: OrdersResponse = {
      ledgerVersion: "100",
      marketId: market.id,
      owner,
      orders: [{
        orderId: "44",
        marketId: market.id,
        owner,
        isBid: true,
        price: "22000000000",
        originalSize: "1000000",
        size: "750000",
        clientOrderId: "maker-bid-44",
      }],
    };
    const trades: TradesResponse = { ledgerVersion: "100", marketId: market.id, trades: [] };
    client.setQueryData(["orders", "http://api", market.id, owner], orders);
    client.setQueryData(["trades", "http://api", market.id], trades);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...orders, ledgerVersion: "101", orders: [] }), { status: 200 })));

    renderWithQuery(<MarketActivity apiBase="http://api" market={market} tab="orders" onTab={vi.fn()} />, client);

    expect(screen.getByRole("tab", { name: "My orders (1)" })).toBeVisible();
    expect(screen.getByText("maker-bid-44")).toBeVisible();
    expect(screen.getByText("0.75")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "cancel_order_by_client_id",
      [market.id, "maker-bid-44"],
    ));
    await waitFor(() => expect(screen.queryByText("maker-bid-44")).not.toBeInTheDocument());
    expect(setStatus).toHaveBeenCalledWith("Order cancelled", "ok");
  });
});
