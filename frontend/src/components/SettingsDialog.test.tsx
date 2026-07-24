import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsDialog } from "./SettingsDialog";

const createWebWalletSession = vi.hoisted(() => vi.fn());
const verifyWebWalletSession = vi.hoisted(() => vi.fn());
const config = vi.hoisted(() => ({
  settings: { moduleAddress: "0xcafe", apiBase: "http://127.0.0.1:3000", network: "local" as const, marketId: "0" },
}));

vi.mock("../../web-wallet.mjs", () => ({ createWebWalletSession, verifyWebWalletSession }));
vi.mock("../providers/ConfigProvider", () => ({ useConfig: () => config }));

describe("SettingsDialog Web Wallet", () => {
  beforeEach(() => {
    createWebWalletSession.mockReset();
    verifyWebWalletSession.mockReset();
    createWebWalletSession.mockReturnValue({ address: "0xderived" });
    verifyWebWalletSession.mockResolvedValue({ address: "0xabc123", chainId: 164 });
  });

  it("activates and persists a verified Localnet Web Wallet", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    render(<SettingsDialog open onClose={vi.fn()} reload={reload} />);

    await user.click(screen.getByRole("checkbox", { name: /Use Web Wallet as active signer/i }));
    await user.type(screen.getByRole("textbox", { name: "Web Wallet RPC URL" }), "http://127.0.0.1:8080/v1");
    await user.type(screen.getByLabelText("Ed25519 private key"), "ed25519-priv-0x1234");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => expect(verifyWebWalletSession).toHaveBeenCalledWith({ address: "0xderived" }, "local"));
    expect(createWebWalletSession).toHaveBeenCalledWith({
      network: "local",
      rpcUrl: "http://127.0.0.1:8080/v1",
      rpcApiKey: "",
      privateKey: "ed25519-priv-0x1234",
    });
    expect(JSON.parse(localStorage.getItem("aptos-clob-swap-web-wallet")!)).toEqual({
      enabled: true,
      rpcUrl: "http://127.0.0.1:8080/v1",
      rpcApiKey: "",
      privateKey: "ed25519-priv-0x1234",
      address: "0xabc123",
      chainId: 164,
    });
    expect(reload).toHaveBeenCalledOnce();
  });
});
