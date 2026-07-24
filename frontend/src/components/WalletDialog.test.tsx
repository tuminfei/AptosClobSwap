import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WalletDialog } from "./WalletDialog";

const adapter = vi.hoisted(() => ({
  wallets: [],
  notDetectedWallets: [],
  connect: vi.fn(),
}));
const chain = vi.hoisted(() => ({
  account: null as string | null,
  connected: false,
  mode: "extension" as "extension" | "web",
  name: null as string | null,
  activateWebWallet: vi.fn(),
  signOut: vi.fn(),
}));
const portfolio = vi.hoisted(() => ({
  data: undefined,
  isPending: false,
  isFetching: false,
  error: null,
}));
const invalidateQueries = vi.hoisted(() => vi.fn());
const config = vi.hoisted(() => ({
  deployment: {
    configured: true,
    network: "devnet",
    moduleAddress: "0xcafe",
    restUrl: "https://api.devnet.aptoslabs.com/v1",
    chainId: 243,
  },
  settings: {
    moduleAddress: "0xcafe",
    apiBase: "http://127.0.0.1:3000",
    network: "devnet" as const,
    marketId: "0",
  },
}));

vi.mock("@aptos-labs/wallet-adapter-react", () => ({ useWallet: () => adapter }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries }) }));
vi.mock("../hooks/useMarketQueries", () => ({ useWalletBalances: () => portfolio }));
vi.mock("../providers/ChainWalletProvider", () => ({ useChainWallet: () => chain }));
vi.mock("../providers/ConfigProvider", () => ({ useConfig: () => config }));

describe("WalletDialog sign-in UX", () => {
  beforeEach(() => {
    localStorage.clear();
    chain.account = null;
    chain.connected = false;
    chain.mode = "extension";
    chain.name = null;
    chain.activateWebWallet.mockReset();
    chain.signOut.mockReset();
    chain.activateWebWallet.mockResolvedValue({ address: "0xabc123", chainId: 243 });
    chain.signOut.mockResolvedValue(undefined);
  });

  it("offers Web Wallet beside extensions and exposes the private key directly", async () => {
    const user = userEvent.setup();
    render(<WalletDialog open onClose={vi.fn()} />);

    await user.click(screen.getByRole("tab", { name: /Web Wallet/i }));
    expect(screen.getByLabelText("Ed25519 private key")).toBeVisible();
    expect(screen.getByText("Advanced RPC settings")).toBeVisible();
    await user.type(screen.getByLabelText("Ed25519 private key"), "ed25519-test-key");
    await user.click(screen.getByRole("button", { name: "Activate Web Wallet" }));

    await waitFor(() => expect(chain.activateWebWallet).toHaveBeenCalledWith({
      network: "devnet",
      rpcUrl: "https://api.devnet.aptoslabs.com/v1",
      rpcApiKey: "",
      privateKey: "ed25519-test-key",
    }));
  });

  it("confirms that Web Wallet sign-out clears browser credentials", async () => {
    chain.account = "0xabc123";
    chain.connected = true;
    chain.mode = "web";
    chain.name = "Web Wallet";
    const user = userEvent.setup();
    render(<WalletDialog open onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByText("Remove this Web Wallet?")).toBeVisible();
    expect(screen.getByText(/deletes the saved private key and RPC API key/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Sign out & clear key" }));
    await waitFor(() => expect(chain.signOut).toHaveBeenCalledOnce());
  });
});
