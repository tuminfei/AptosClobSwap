import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { market, owner } from "../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../test/render";
import { ExchangePanel } from "./ExchangePanel";

const wallet = vi.hoisted(() => ({
  account: "0x1234" as string | null,
  connected: true,
  mode: "web" as const,
  name: "Web Wallet" as string | null,
  submitEntry: vi.fn(),
}));
const setStatus = vi.hoisted(() => vi.fn());
const config = vi.hoisted(() => ({ settings: { moduleAddress: "0xcafe", apiBase: "http://api", network: "local" as const, marketId: "7" } }));

vi.mock("../providers/ChainWalletProvider", () => ({ useChainWallet: () => wallet }));
vi.mock("../providers/ConfigProvider", () => ({ useConfig: () => config }));
vi.mock("../providers/StatusProvider", () => ({ useStatus: () => ({ message: "", kind: "idle", setStatus }) }));

const quote = {
  marketId: market.id,
  amountOut: "400000",
  amountInUsed: "92000000",
  feeAmount: "276000",
  fillCount: 1,
  worstPrice: "230000000",
  fills: [{ baseSize: "400000", grossQuote: "92000000" }],
};

function stubQuote() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(quote), { status: 200 })));
}

describe("ExchangePanel Web Wallet operations", () => {
  beforeEach(() => {
    wallet.submitEntry.mockReset();
    wallet.submitEntry.mockResolvedValue({ hash: "0xtrade" });
    setStatus.mockReset();
    stubQuote();
  });

  it("submits exact-in buys and sells with precision-aware arguments", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithQuery(<ExchangePanel apiBase="http://api" market={market} onFund={vi.fn()} onOrderPlaced={vi.fn()} />);

    await user.type(screen.getByRole("textbox", { name: /Sell amount · APT/i }), "1");
    await user.type(screen.getByRole("textbox", { name: /Limit price/i }), "2.3");
    await user.type(screen.getByRole("textbox", { name: /Minimum received · BBB/i }), "0.1");
    await screen.findByText("Executable quote ready.");
    await user.click(screen.getByRole("button", { name: "Buy BBB" }));
    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "swap_exact_in",
      [market.id, true, "100000000", "100000", "23000000000", 20],
    ));
    unmount();

    wallet.submitEntry.mockClear();
    renderWithQuery(<ExchangePanel apiBase="http://api" market={market} onFund={vi.fn()} onOrderPlaced={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Sell" }));
    await user.type(screen.getByRole("textbox", { name: /Sell amount · BBB/i }), "1");
    await user.type(screen.getByRole("textbox", { name: /Limit price/i }), "2");
    await user.type(screen.getByRole("textbox", { name: /Minimum received · APT/i }), "1");
    await screen.findByText("Executable quote ready.");
    await user.click(screen.getByRole("button", { name: "Sell BBB" }));
    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "swap_exact_in",
      [market.id, false, "1000000", "100000000", "20000000000", 20],
    ));
  });

  it("submits an exact-out buy and keeps the sell side disabled", async () => {
    const user = userEvent.setup();
    renderWithQuery(<ExchangePanel apiBase="http://api" market={market} onFund={vi.fn()} onOrderPlaced={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Exact out" }));
    expect(screen.getByRole("button", { name: "Sell" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /Buy amount · BBB/i }), "0.5");
    await user.type(screen.getByRole("textbox", { name: /Limit price/i }), "2.3");
    await user.type(screen.getByRole("textbox", { name: /Maximum spent · APT/i }), "2");
    await screen.findByText("Executable quote ready.");
    await user.click(screen.getByRole("button", { name: "Buy BBB (exact output)" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "swap_exact_out",
      [market.id, true, "500000", "200000000", "23000000000", 20],
    ));
  });

  it("places a POST_ONLY maker order using the Web Wallet Vault balance", async () => {
    const user = userEvent.setup();
    const onOrderPlaced = vi.fn();
    const client = createTestQueryClient();
    client.setQueryData(["vault-balance", "http://api", owner, market.quoteAsset], {
      owner,
      asset: market.quoteAsset,
      available: "1000000000",
      reserved: "0",
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      owner,
      asset: market.quoteAsset,
      available: "780000000",
      reserved: "220000000",
    }), { status: 200 })));
    wallet.submitEntry.mockResolvedValue({
      hash: "0xmaker",
      committed: {
        version: "101",
        hash: "0xmaker",
        events: [{ type: "0xcafe::swap_events::OrderPlaced", data: { order_id: "99", market_id: market.id, owner, is_bid: true, price: "220000000", original_size: "1000000", remaining_size: "1000000", client_order_id: { vec: ["page-maker"] }, cancelled: false } }],
      },
    });

    renderWithQuery(<ExchangePanel apiBase="http://api" market={market} onFund={vi.fn()} onOrderPlaced={onOrderPlaced} />, client);
    await user.click(screen.getByRole("button", { name: "Maker" }));
    await user.type(screen.getByRole("textbox", { name: /Price/i }), "2.2");
    await user.type(screen.getByRole("textbox", { name: /Base size/i }), "1");
    const clientId = screen.getByRole("textbox", { name: "Client order ID" });
    await user.clear(clientId);
    await user.type(clientId, "page-maker");
    await user.click(screen.getByRole("button", { name: "Bid for BBB" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "place_limit_order_with_client_id",
      [market.id, "22000000000", "1000000", true, true, "page-maker", 20],
    ));
    expect(onOrderPlaced).toHaveBeenCalledOnce();
    expect(onOrderPlaced).toHaveBeenCalledWith("open");
    expect(setStatus).toHaveBeenCalledWith("Open order confirmed and shown in My orders", "ok");
  });

  it("turns a clicked ask level into a crossing bid with price and size prefilled", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    const onOrderPlaced = vi.fn();
    client.setQueryData(["vault-balance", "http://api", owner, market.quoteAsset], {
      owner,
      asset: market.quoteAsset,
      available: "1000000000",
      reserved: "0",
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      owner,
      asset: market.quoteAsset,
      available: "780000000",
      reserved: "220000000",
    }), { status: 200 })));

    renderWithQuery(<ExchangePanel
      apiBase="http://api"
      market={market}
      bookSelection={{ side: "asks", price: "22000000000", size: "1000000", requestId: 1 }}
      onFund={vi.fn()}
      onOrderPlaced={onOrderPlaced}
    />, client);

    expect(await screen.findByRole("heading", { name: "Maker order" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Bid" })).toHaveClass("active");
    expect(screen.getByRole("textbox", { name: /Price/i })).toHaveValue("2.2");
    expect(screen.getByRole("textbox", { name: /Base size/i })).toHaveValue("1");
    expect(screen.getByRole("checkbox", { name: "POST_ONLY" })).not.toBeChecked();
    expect(screen.getByText(/Price and displayed level size are prefilled/i)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Bid for BBB" }));
    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "place_limit_order_with_client_id",
      [market.id, "22000000000", "1000000", true, false, expect.any(String), 20],
    ));
    expect(onOrderPlaced).toHaveBeenCalledWith("executed");
    expect(setStatus).toHaveBeenCalledWith("Order executed; market trades and balances were refreshed", "ok");
  });

  it("explains POST_ONLY crossing protection and can switch to immediate matching", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    client.setQueryData(["vault-balance", "http://api", owner, market.baseAsset], {
      owner,
      asset: market.baseAsset,
      available: "5000000",
      reserved: "1000000",
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      owner,
      asset: market.baseAsset,
      available: "5000000",
      reserved: "1000000",
    }), { status: 200 })));

    renderWithQuery(<ExchangePanel
      apiBase="http://api"
      market={market}
      depth={{
        ledgerVersion: "200",
        marketId: market.id,
        asks: [{ price: "23000000000", size: "1000000" }],
        bids: [{ price: "21000000000", size: "2000000" }],
      }}
      onFund={vi.fn()}
      onOrderPlaced={vi.fn()}
    />, client);

    await user.click(screen.getByRole("button", { name: "Maker" }));
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await user.type(screen.getByRole("textbox", { name: /Price/i }), "2");
    await user.type(screen.getByRole("textbox", { name: /Base size/i }), "1");

    expect(screen.getByText("Ask crosses best bid 2.1")).toBeVisible();
    expect(screen.getByText(/cannot rest at 2: it would take existing liquidity/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "POST_ONLY cannot cross best bid" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Allow immediate match" }));
    expect(screen.getByRole("checkbox", { name: "POST_ONLY" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Sell BBB at book" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_router",
      "place_limit_order_with_client_id",
      [market.id, "20000000000", "1000000", false, false, expect.any(String), 20],
    ));
  });

  it("reports self-trade prevention instead of claiming a fill", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    const onOrderPlaced = vi.fn();
    client.setQueryData(["vault-balance", "http://api", owner, market.quoteAsset], {
      owner,
      asset: market.quoteAsset,
      available: "1000000000",
      reserved: "0",
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      owner,
      asset: market.quoteAsset,
      available: "780000000",
      reserved: "220000000",
    }), { status: 200 })));
    wallet.submitEntry.mockResolvedValue({
      hash: "0xself",
      committed: {
        version: "102",
        hash: "0xself",
        events: [
          {
            type: "0x7::market_types::OrderEvent",
            data: {
              cancellation_reason: { vec: [{ __variant__: "DisallowedSelfTrading" }] },
              order_id: "98",
              remaining_size: "0",
              status: { __variant__: "CANCELLED" },
            },
          },
          {
            type: "0xcafe::swap_events::OrderPlaced",
            data: {
              order_id: "99",
              market_id: market.id,
              owner,
              is_bid: true,
              price: "22000000000",
              original_size: "1000000",
              remaining_size: "1000000",
              client_order_id: { vec: ["self-cross"] },
              cancelled: false,
            },
          },
        ],
      },
    });

    renderWithQuery(<ExchangePanel apiBase="http://api" market={market} onFund={vi.fn()} onOrderPlaced={onOrderPlaced} />, client);
    await user.click(screen.getByRole("button", { name: "Maker" }));
    await user.type(screen.getByRole("textbox", { name: /Price/i }), "2.2");
    await user.type(screen.getByRole("textbox", { name: /Base size/i }), "1");
    await user.click(screen.getByRole("button", { name: "Bid for BBB" }));

    await waitFor(() => expect(onOrderPlaced).toHaveBeenCalledWith("open"));
    expect(setStatus).toHaveBeenCalledWith(
      "Self-trade prevented: the resting opposite order was cancelled and no market trade was recorded",
      "error",
    );
  });
});
