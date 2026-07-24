import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithQuery } from "../test/render";
import { LaunchTokenDialog } from "./LaunchTokenDialog";

const wallet = vi.hoisted(() => ({
  account: "0x1234" as string | null,
  connected: true,
  mode: "extension" as const,
  name: "Test Wallet" as string | null,
  submitEntry: vi.fn(),
}));
const factoryIds = vi.hoisted(() => vi.fn());

vi.mock("../providers/ChainWalletProvider", () => ({ useChainWallet: () => wallet }));
vi.mock("../lib/api", () => ({ api: { factoryIds } }));

describe("LaunchTokenDialog", () => {
  beforeEach(() => {
    wallet.submitEntry.mockReset();
    factoryIds.mockReset();
    factoryIds.mockResolvedValue({ tokenId: "12", marketId: "7" });
  });

  it("keeps market creation retryable without publishing the token twice", async () => {
    const user = userEvent.setup();
    wallet.submitEntry
      .mockResolvedValueOnce({ hash: "0xtoken" })
      .mockRejectedValueOnce(new Error("market temporarily unavailable"))
      .mockResolvedValueOnce({ hash: "0xmarket" });

    renderWithQuery(<LaunchTokenDialog open onClose={vi.fn()} apiBase="http://api" />);
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Example Token");
    await user.type(screen.getByRole("textbox", { name: "Symbol" }), "ext");
    await user.click(screen.getByRole("button", { name: "Publish token" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenNthCalledWith(
      1,
      "token_factory",
      "publish_token",
      ["Example Token", "EXT", 8, "100000000000000", "", "", false, "1", "1", "1", "0"],
    ));
    const createMarket = await screen.findByRole("button", { name: "Create APT market (step 2)" });
    expect(screen.getByText(/Token 12 published/i)).toBeVisible();

    await user.click(createMarket);
    expect(await screen.findByText("market temporarily unavailable")).toBeVisible();
    expect(screen.getByRole("button", { name: "Create APT market (step 2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Create APT market (step 2)" }));
    await waitFor(() => expect(wallet.submitEntry).toHaveBeenNthCalledWith(
      3,
      "token_factory",
      "create_apt_market",
      ["12", "100000000", "10000", "10000", "30"],
    ));
    expect(await screen.findByText("Token 12 and market 7 created successfully.")).toBeVisible();
    expect(wallet.submitEntry.mock.calls.filter((call) => call[1] === "publish_token")).toHaveLength(1);
  });

  it("publishes a token without requesting factory IDs when market creation is disabled", async () => {
    const user = userEvent.setup();
    wallet.submitEntry.mockResolvedValue({ hash: "0xtoken" });
    renderWithQuery(<LaunchTokenDialog open onClose={vi.fn()} apiBase="http://api" />);

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Token Only");
    await user.type(screen.getByRole("textbox", { name: "Symbol" }), "one");
    await user.click(screen.getByRole("checkbox", { name: "Create a TOKEN / APT market" }));
    await user.click(screen.getByRole("button", { name: "Publish token" }));

    await waitFor(() => expect(wallet.submitEntry).toHaveBeenCalledTimes(1));
    expect(factoryIds).not.toHaveBeenCalled();
    expect(await screen.findByText("Token published successfully.")).toBeVisible();
  });
});
