import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TradingGuide } from "./TradingGuide";

function renderGuide(options: { network?: "local" | "devnet"; hasMarket?: boolean } = {}) {
  const actions = {
    onWallet: vi.fn(),
    onFaucet: vi.fn(),
    onFund: vi.fn(),
    onLaunch: vi.fn(),
    onTrade: vi.fn(),
  };
  render(<TradingGuide
    network={options.network ?? "local"}
    hasMarket={options.hasMarket ?? true}
    {...actions}
  />);
  return actions;
}

describe("TradingGuide", () => {
  it("presents the new-user path and links each workflow to its action", async () => {
    const user = userEvent.setup();
    const actions = renderGuide();

    expect(screen.getByRole("heading", { name: "从钱包资产到链上成交" })).toBeVisible();
    expect(screen.getByText("连接钱包", { selector: ".onboarding-track strong" })).toBeVisible();
    expect(screen.getByText("Vault Available", { selector: ".guide-flow-lane strong" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: /02 创建 Token 与 Market/i }));
    expect(screen.getByRole("heading", { name: "创建 Token 与 Market" })).toBeVisible();
    expect(screen.getByText("一次签名提交")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "创建 Token / Market" }));
    expect(actions.onLaunch).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: /03 Swap 即时交易/i }));
    expect(screen.getByText(/Swap 不依赖 AMM 资金池/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "前往 Swap" }));
    expect(actions.onTrade).toHaveBeenCalledOnce();
  });

  it("adapts onboarding actions to network and market availability", () => {
    renderGuide({ network: "devnet", hasMarket: false });

    expect(screen.queryByRole("button", { name: "领取测试资产" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "等待市场创建" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /03Vault/i })).toBeDisabled();
  });
});
