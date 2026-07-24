import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithQuery } from "../test/render";
import { FaucetDialog } from "./FaucetDialog";

const wallet = vi.hoisted(() => ({
  account: "0x1234" as string | null,
  connected: true,
  mode: "web" as const,
  name: "Web Wallet" as string | null,
  submitEntry: vi.fn(),
}));
const config = vi.hoisted(() => ({
  deployment: { configured: true, network: "local", moduleAddress: "0xcafe", restUrl: "http://127.0.0.1:8080/v1" },
  settings: { moduleAddress: "0xcafe", apiBase: "http://api", network: "local" as const, marketId: "0" },
}));

vi.mock("../providers/ChainWalletProvider", () => ({ useChainWallet: () => wallet }));
vi.mock("../providers/ConfigProvider", () => ({ useConfig: () => config }));

describe("FaucetDialog", () => {
  beforeEach(() => {
    wallet.submitEntry.mockReset();
    wallet.submitEntry.mockResolvedValue({ hash: "0xclaim" });
  });

  it("funds APT and claims trading assets for the active Web Wallet", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ amount: "100000000", transactionHashes: ["0xfund"] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<FaucetDialog open onClose={vi.fn()} apiBase="http://api" />);

    await user.click(screen.getByRole("button", { name: "Claim 1 APT" }));
    expect(await screen.findByText("1 APT added for Localnet gas.")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith("http://api/v1/faucet/apt", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ address: "0x1234" }),
    }));

    await user.click(screen.getByRole("button", { name: "Claim tBASE + tQUOTE" }));
    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledWith("test_faucet", "claim", []));
    expect(await screen.findByText(/added to the wallet and trading vault/i)).toBeVisible();
  });
});
