import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChainWalletProvider, useChainWallet } from "./ChainWalletProvider";

const adapter = vi.hoisted(() => ({
  account: null,
  connected: false,
  wallet: null,
  disconnect: vi.fn(),
  signAndSubmitTransaction: vi.fn(),
}));
const createWebWalletSession = vi.hoisted(() => vi.fn());
const submitWebWalletEntry = vi.hoisted(() => vi.fn());
const verifyWebWalletSession = vi.hoisted(() => vi.fn());
const config = vi.hoisted(() => ({
  deployment: { configured: true, network: "local", moduleAddress: "0xcafe", restUrl: "http://127.0.0.1:8080/v1", chainId: 164 },
  settings: { moduleAddress: "0xcafe", apiBase: "http://127.0.0.1:3000", network: "local" as const, marketId: "0" },
}));

vi.mock("@aptos-labs/wallet-adapter-react", () => ({ useWallet: () => adapter }));
vi.mock("../../web-wallet.mjs", () => ({
  createWebWalletSession,
  submitWebWalletEntry,
  verifyWebWalletSession,
}));
vi.mock("./ConfigProvider", () => ({ useConfig: () => config }));

function Probe() {
  const wallet = useChainWallet();
  return <div><span>{wallet.mode}:{wallet.name}:{wallet.account}</span><button type="button" onClick={() => wallet.submitEntry("test_faucet", "claim", [])}>Submit</button><button type="button" onClick={wallet.signOut}>Sign out</button><button type="button" onClick={() => wallet.activateWebWallet({ network: "local", rpcUrl: "http://127.0.0.1:8080/v1", rpcApiKey: "api-key", privateKey: "new-key" })}>Activate</button></div>;
}

describe("ChainWalletProvider Web Wallet mode", () => {
  beforeEach(() => {
    createWebWalletSession.mockReset();
    submitWebWalletEntry.mockReset();
    verifyWebWalletSession.mockReset();
    adapter.disconnect.mockReset();
    createWebWalletSession.mockReturnValue({ address: "0xweb", account: {}, aptos: {} });
    submitWebWalletEntry.mockResolvedValue({ hash: "0x1" });
    verifyWebWalletSession.mockResolvedValue({ address: "0xweb", chainId: 164 });
    localStorage.setItem("aptos-clob-swap-web-wallet", JSON.stringify({
      enabled: true,
      rpcUrl: "http://127.0.0.1:8080/v1",
      rpcApiKey: "",
      privateKey: "ed25519-priv-0x1234",
      chainId: 164,
      address: "0xweb",
    }));
  });

  it("uses the isolated Web Wallet signer without invoking an extension", async () => {
    const user = userEvent.setup();
    render(<ChainWalletProvider><Probe /></ChainWalletProvider>);

    expect(await screen.findByText("web:Web Wallet:0xweb")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(submitWebWalletEntry).toHaveBeenCalledWith(
      expect.objectContaining({ address: "0xweb" }),
      { data: { function: "0xcafe::test_faucet::claim", typeArguments: [], functionArguments: [] } },
    ));
    expect(adapter.signAndSubmitTransaction).not.toHaveBeenCalled();
  });

  it("signs out and removes saved Web Wallet credentials", async () => {
    const user = userEvent.setup();
    render(<ChainWalletProvider><Probe /></ChainWalletProvider>);

    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("extension::")).toBeVisible();
    expect(JSON.parse(localStorage.getItem("aptos-clob-swap-web-wallet")!)).toEqual({
      enabled: false,
      rpcUrl: "http://127.0.0.1:8080/v1",
      rpcApiKey: "",
      privateKey: "",
      chainId: null,
      address: "",
    });
  });

  it("activates and verifies Web Wallet directly from the wallet entry flow", async () => {
    const user = userEvent.setup();
    render(<ChainWalletProvider><Probe /></ChainWalletProvider>);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await user.click(screen.getByRole("button", { name: "Activate" }));

    expect(await screen.findByText("web:Web Wallet:0xweb")).toBeVisible();
    expect(verifyWebWalletSession).toHaveBeenCalledWith(
      expect.objectContaining({ address: "0xweb" }),
      "local",
    );
    expect(JSON.parse(localStorage.getItem("aptos-clob-swap-web-wallet")!)).toEqual({
      enabled: true,
      rpcUrl: "http://127.0.0.1:8080/v1",
      rpcApiKey: "api-key",
      privateKey: "new-key",
      chainId: 164,
      address: "0xweb",
    });
  });
});
