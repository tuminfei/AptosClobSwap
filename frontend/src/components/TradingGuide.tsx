import { useState } from "react";
import type { NetworkName } from "../types";

type WorkflowId = "vault" | "factory" | "swap" | "maker";

interface GuideStep {
  title: string;
  detail: string;
}

interface GuideLane {
  label: string;
  tone: "green" | "blue" | "gold" | "purple";
  steps: GuideStep[];
}

interface Workflow {
  id: WorkflowId;
  index: string;
  title: string;
  eyebrow: string;
  summary: string;
  lanes: GuideLane[];
  rules: Array<{ label: string; value: string }>;
  action: "fund" | "launch" | "trade";
  actionLabel: string;
}

const workflows: Workflow[] = [
  {
    id: "vault",
    index: "01",
    title: "交易金库",
    eyebrow: "Wallet 与撮合引擎之间的资金层",
    summary: "钱包资产必须先充值到 Vault Available 才能交易。挂单后抵押资产进入 Reserved，成交、撤单或提现都会同步更新余额。",
    lanes: [
      {
        label: "充值 Deposit",
        tone: "green",
        steps: [
          { title: "钱包资产", detail: "APT 或市场支持的 Fungible Asset" },
          { title: "选择 Token 与数量", detail: "只显示去重后的可交易资产" },
          { title: "签名充值交易", detail: "资产从钱包转入 swap_vault" },
          { title: "Vault Available", detail: "到账后可用于 Swap 或 Maker" },
        ],
      },
      {
        label: "提现 Withdraw",
        tone: "blue",
        steps: [
          { title: "检查 Reserved", detail: "挂单占用的资金不能直接提现" },
          { title: "必要时撤单", detail: "撤单后抵押资金回到 Available" },
          { title: "签名提现交易", detail: "选择 Token 和可用数量" },
          { title: "返回钱包", detail: "资产回到个人 Wallet balance" },
        ],
      },
    ],
    rules: [
      { label: "Available", value: "可下单、可提现" },
      { label: "Reserved", value: "Maker 挂单锁定，不可提现" },
      { label: "Gas", value: "交易 Gas 始终由钱包中的 APT 支付" },
    ],
    action: "fund",
    actionLabel: "管理交易金库",
  },
  {
    id: "factory",
    index: "02",
    title: "创建 Token 与 Market",
    eyebrow: "Token Factory 与 Market Registry",
    summary: "系统同时支持分步创建和一次性创建。Market 配置包含资产地址、精度、tick、lot 和手续费，发布后作为不可变撮合参数使用。",
    lanes: [
      {
        label: "分步创建 Split",
        tone: "blue",
        steps: [
          { title: "创建 Token", detail: "填写名称、符号、精度和初始供应量" },
          { title: "保留 Mint Authority", detail: "token_factory 保存后续铸币权限" },
          { title: "创建 APT Market", detail: "选择已创建 Token 并配置 tick / lot" },
          { title: "市场可发现", detail: "前端与后端自动读取新交易对" },
        ],
      },
      {
        label: "原子创建 Atomic",
        tone: "purple",
        steps: [
          { title: "填写 Token 参数", detail: "名称、符号、精度和供应量" },
          { title: "填写 Market 参数", detail: "价格步长、数量步长和手续费" },
          { title: "一次签名提交", detail: "同一交易创建 Token + APT Market" },
          { title: "Token 与市场同时生效", detail: "失败时整体回滚，不产生半成品" },
        ],
      },
    ],
    rules: [
      { label: "Token only", value: "先发币，稍后再创建市场" },
      { label: "Atomic", value: "一次交易完成 Token + Market" },
      { label: "Precision", value: "订单价格和数量必须对齐 tick / lot" },
    ],
    action: "launch",
    actionLabel: "创建 Token / Market",
  },
  {
    id: "swap",
    index: "03",
    title: "Swap 即时交易",
    eyebrow: "IOC Taker Order · 使用现有订单簿",
    summary: "Swap 不依赖 AMM 资金池，而是按价格优先从 Order Book 吃单。Exact-in 固定投入，Exact-out 固定买入数量，两者都使用限价保护。",
    lanes: [
      {
        label: "Exact-in",
        tone: "green",
        steps: [
          { title: "输入固定投入", detail: "确定要卖出的 Token 数量" },
          { title: "设置最低收到与限价", detail: "限制最差成交结果" },
          { title: "Quote 遍历订单簿", detail: "展示平均价、最差价、手续费和 fills" },
          { title: "IOC 撮合结算", detail: "立即成交可执行部分，未成交部分不挂单" },
        ],
      },
      {
        label: "Exact-out Buy",
        tone: "gold",
        steps: [
          { title: "输入固定买入量", detail: "确定需要收到的 Base Token" },
          { title: "设置最大支付", detail: "限制 Quote Token 的最高支出" },
          { title: "检查完整流动性", detail: "订单簿必须能完全满足目标数量" },
          { title: "成交并退还余量", detail: "实际支出不超过最大支付上限" },
        ],
      },
    ],
    rules: [
      { label: "Liquidity", value: "必须有对手方 Maker 挂单" },
      { label: "Protection", value: "Limit price + 最低收到 / 最大支付" },
      { label: "Fee", value: "按市场 feeBps 在结算时收取" },
    ],
    action: "trade",
    actionLabel: "前往 Swap",
  },
  {
    id: "maker",
    index: "04",
    title: "Maker 限价挂单",
    eyebrow: "GTC Limit Order · 提供订单簿流动性",
    summary: "Maker 可以在多个非交叉价格档位挂 Bid 或 Ask。抵押资产会被锁定；订单成交后结算，撤单后剩余抵押返回 Vault Available。",
    lanes: [
      {
        label: "挂单 Place",
        tone: "purple",
        steps: [
          { title: "选择 Bid / Ask", detail: "Bid 锁定 Quote，Ask 锁定 Base" },
          { title: "输入价格与数量", detail: "必须对齐市场 tick 和 lot" },
          { title: "锁定抵押资产", detail: "Available 转入 Reserved" },
          { title: "撮合或进入 Order Book", detail: "按价格优先、时间优先排队" },
        ],
      },
      {
        label: "结束 Close",
        tone: "blue",
        steps: [
          { title: "全部或部分成交", detail: "成交结果进入 Market trades" },
          { title: "剩余订单继续挂单", detail: "My orders 显示实时 remaining size" },
          { title: "用户主动撤单", detail: "可按 Order ID 或 Client ID 取消" },
          { title: "释放剩余抵押", detail: "Reserved 返回 Vault Available" },
        ],
      },
    ],
    rules: [
      { label: "POST_ONLY", value: "只挂单，不允许立即吃对手盘" },
      { label: "Crossing", value: "关闭 POST_ONLY 后可作为可成交限价单" },
      { label: "Self trade", value: "同一账户的对手订单不会自成交" },
    ],
    action: "trade",
    actionLabel: "前往 Maker",
  },
];

const onboarding = [
  { index: "1", title: "连接钱包", detail: "Wallet Extension 或 Web Wallet" },
  { index: "2", title: "准备资产", detail: "获取 APT 与交易 Token" },
  { index: "3", title: "充值 Vault", detail: "将可交易资金存入金库" },
  { index: "4", title: "选择交易方式", detail: "Swap 即时成交或 Maker 挂单" },
  { index: "5", title: "查看与退出", detail: "检查成交、撤单或提现" },
];

export function TradingGuide({
  network,
  hasMarket,
  onWallet,
  onFaucet,
  onFund,
  onLaunch,
  onTrade,
}: {
  network: NetworkName;
  hasMarket: boolean;
  onWallet: () => void;
  onFaucet: () => void;
  onFund: () => void;
  onLaunch: () => void;
  onTrade: () => void;
}) {
  const [selected, setSelected] = useState<WorkflowId>("vault");
  const workflow = workflows.find((item) => item.id === selected)!;

  function runWorkflowAction() {
    if (workflow.action === "fund") onFund();
    else if (workflow.action === "launch") onLaunch();
    else onTrade();
  }

  return <main className="guide-page">
    <header className="guide-header">
      <div><span className="guide-kicker">GETTING STARTED · {network.toUpperCase()}</span><h1>从钱包资产到链上成交</h1><p>理解 Aptos CLOB Swap 的资金、市场与订单生命周期，然后从任意一步直接进入操作。</p></div>
      <div className="guide-header-actions">
        <button className="button secondary" type="button" onClick={onWallet}>连接钱包</button>
        {network === "local" && <button className="button secondary" type="button" onClick={onFaucet}>领取测试资产</button>}
        <button className="button primary" type="button" disabled={!hasMarket} onClick={onTrade}>{hasMarket ? "开始交易" : "等待市场创建"}</button>
      </div>
    </header>

    <section className="guide-onboarding" aria-labelledby="onboarding-title">
      <div className="guide-section-heading"><div><span>NEW USER PATH</span><h2 id="onboarding-title">新用户基础流程</h2></div><small>所有交易均由钱包签名并在 Aptos 链上结算</small></div>
      <ol className="onboarding-track">
        {onboarding.map((step) => <li key={step.index}><span>{step.index}</span><div><strong>{step.title}</strong><small>{step.detail}</small></div></li>)}
      </ol>
      <div className="guide-quick-actions">
        <button type="button" onClick={onWallet}><span>01</span><strong>Wallet</strong><small>连接或切换签名账户</small></button>
        {network === "local" && <button type="button" onClick={onFaucet}><span>02</span><strong>Faucet</strong><small>领取本地测试 APT / Token</small></button>}
        <button type="button" disabled={!hasMarket} onClick={onFund}><span>03</span><strong>Vault</strong><small>充值、提现与查看锁仓</small></button>
        <button type="button" onClick={onLaunch}><span>04</span><strong>Factory</strong><small>创建 Token 与交易市场</small></button>
      </div>
    </section>

    <section className="guide-workflows" aria-labelledby="workflow-title">
      <div className="guide-section-heading"><div><span>BUSINESS FLOWS</span><h2 id="workflow-title">核心业务流程</h2></div><small>选择流程查看资产和订单在链上的状态变化</small></div>
      <div className="guide-workflow-layout">
        <nav className="guide-workflow-nav" aria-label="业务流程">
          {workflows.map((item) => <button key={item.id} className={item.id === selected ? "active" : ""} type="button" onClick={() => setSelected(item.id)}><span>{item.index}</span><div><strong>{item.title}</strong><small>{item.eyebrow}</small></div></button>)}
        </nav>
        <article className="guide-workflow-detail">
          <header><div><span>{workflow.eyebrow}</span><h2>{workflow.title}</h2><p>{workflow.summary}</p></div><button className="button secondary" type="button" disabled={!hasMarket && workflow.action !== "launch"} onClick={runWorkflowAction}>{workflow.actionLabel}</button></header>
          <div className="guide-flow-lanes">
            {workflow.lanes.map((lane) => <FlowLane key={lane.label} lane={lane} />)}
          </div>
          <dl className="guide-rules">
            {workflow.rules.map((rule) => <div key={rule.label}><dt>{rule.label}</dt><dd>{rule.value}</dd></div>)}
          </dl>
        </article>
      </div>
    </section>

    <section className="guide-trade-compare" aria-labelledby="compare-title">
      <div className="guide-section-heading"><div><span>SWAP VS MAKER</span><h2 id="compare-title">如何选择交易类型</h2></div></div>
      <div className="trade-compare-table">
        <div className="trade-compare-row heading"><span>维度</span><span>Swap</span><span>Maker Order</span></div>
        <div className="trade-compare-row"><strong>目标</strong><span>立即使用现有流动性成交</span><span>在指定价格提供流动性</span></div>
        <div className="trade-compare-row"><strong>订单生命周期</strong><span>IOC，未成交部分立即取消</span><span>GTC，保留到成交或主动撤单</span></div>
        <div className="trade-compare-row"><strong>价格保护</strong><span>限价 + 最低收到 / 最大支付</span><span>限价；POST_ONLY 防止意外吃单</span></div>
        <div className="trade-compare-row"><strong>资金状态</strong><span>成交时从 Vault 结算</span><span>挂单期间进入 Reserved</span></div>
      </div>
    </section>
  </main>;
}

function FlowLane({ lane }: { lane: GuideLane }) {
  return <section className={`guide-flow-lane ${lane.tone}`}>
    <h3>{lane.label}</h3>
    <ol>
      {lane.steps.map((step, index) => <li key={step.title}><span>{String(index + 1).padStart(2, "0")}</span><div><strong>{step.title}</strong><small>{step.detail}</small></div></li>)}
    </ol>
  </section>;
}
