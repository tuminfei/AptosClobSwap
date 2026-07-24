import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { market, owner, secondMarket } from "../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../test/render";
import { FundDialog } from "./FundDialog";

const wallet = vi.hoisted(() => ({
  account: "0x1234" as string | null,
  connected: true,
  mode: "extension" as const,
  name: "Test Wallet" as string | null,
  submitEntry: vi.fn(),
}));

vi.mock("../providers/ChainWalletProvider", () => ({ useChainWallet: () => wallet }));

describe("FundDialog", () => {
  beforeEach(() => {
    wallet.submitEntry.mockReset();
    wallet.submitEntry.mockResolvedValue({ hash: "0x1" });
  });

  it("shows dynamic balances and withdraws the available maximum to the signer", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    client.setQueryData(["vault-balance", "http://api", owner, market.baseAsset], {
      owner,
      asset: market.baseAsset,
      available: "1234000",
      reserved: "500000",
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      owner,
      asset: market.baseAsset,
      available: "0",
      reserved: "500000",
    }), { status: 200 })));

    renderWithQuery(<FundDialog open onClose={vi.fn()} apiBase="http://api" markets={[market, secondMarket]} preferredAsset={market.baseAsset} />, client);

    await waitFor(() => expect(screen.getByText("Available").parentElement).toHaveTextContent("1.234BBB"));
    expect(screen.getByText("Locked in orders").parentElement).toHaveTextContent("0.5BBB");
    expect(screen.getByText("Total in vault").parentElement).toHaveTextContent("1.734BBB");
    await user.click(screen.getByRole("button", { name: "Select token, BBB" }));
    const tokenList = screen.getByRole("listbox", { name: "Supported tokens" });
    expect(tokenList).toHaveTextContent("BBBFungible asset · 6 decimals0xb");
    expect(tokenList).toHaveTextContent("APTNative gas token · 8 decimals0xa");
    expect(tokenList).toHaveTextContent("CCCFungible asset · 6 decimals0xc");
    expect(tokenList).not.toHaveTextContent(/market|BBB \/ APT|CCC \/ APT/i);

    await user.click(screen.getByRole("tab", { name: "Withdraw" }));
    expect(screen.getByText(owner)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Max" }));
    expect(screen.getByRole("textbox", { name: "Withdrawal amount" })).toHaveValue("1.234");
    await user.click(screen.getByRole("button", { name: "Withdraw to wallet" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_vault",
      "withdraw",
      [market.baseAsset, "1234000"],
    ));
    expect(await screen.findByText(/withdrawn to 0x1234/i)).toBeVisible();
  });

  it("converts a decimal deposit to atomic units", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    client.setQueryData(["vault-balance", "http://api", owner, market.baseAsset], {
      owner,
      asset: market.baseAsset,
      available: "0",
      reserved: "0",
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      owner,
      asset: market.baseAsset,
      available: "2500000",
      reserved: "0",
    }), { status: 200 })));

    renderWithQuery(<FundDialog open onClose={vi.fn()} apiBase="http://api" markets={[market]} preferredAsset={market.baseAsset} />, client);
    await user.type(await screen.findByRole("textbox", { name: "Deposit amount" }), "2.5");
    await user.click(screen.getByRole("button", { name: "Deposit to trading vault" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith(
      "swap_vault",
      "deposit",
      [market.baseAsset, "2500000"],
    ));
    expect(await screen.findByText(/2.5 BBB deposited/i)).toBeVisible();
  });
});
