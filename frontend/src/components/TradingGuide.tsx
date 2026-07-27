import { useState } from "react";
import type { NetworkName } from "../types";

type GuideTrack = "clob" | "meme";
type WorkflowId =
  | "vault"
  | "factory"
  | "swap"
  | "maker"
  | "meme-launch"
  | "meme-curve"
  | "meme-graduation";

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
  track: GuideTrack;
  index: string;
  title: string;
  eyebrow: string;
  summary: string;
  lanes: GuideLane[];
  rules: Array<{ label: string; value: string }>;
  action: "fund" | "launch" | "trade" | "meme";
  actionLabel: string;
}

const workflows: Workflow[] = [
  {
    id: "vault",
    track: "clob",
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
    track: "clob",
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
    track: "clob",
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
    track: "clob",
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
  {
    id: "meme-launch",
    track: "meme",
    index: "01",
    title: "创建 Meme 发射",
    eyebrow: "Governed Template · Fixed Supply",
    summary: "创建者从治理启用的经济模板发射固定供应量 Meme。模板预先定义供应量、曲线储备、手续费和毕业参数；成功后代币进入 Curve 阶段，而不是立即创建普通订单簿市场。",
    lanes: [
      {
        label: "创建 Launch",
        tone: "gold",
        steps: [
          { title: "选择经济模板", detail: "读取启用状态、供应量和毕业阈值" },
          { title: "填写代币资料", detail: "名称、Symbol、图标和项目链接" },
          { title: "钱包签名创建", detail: "一次交易创建固定供应量 Fungible Asset" },
          { title: "Curve 开始交易", detail: "Launch 可发现并开放买入与卖出" },
        ],
      },
      {
        label: "资产安全",
        tone: "purple",
        steps: [
          { title: "供应量一次铸造", detail: "合约不持久保存 MintRef" },
          { title: "曲线库存隔离", detail: "每个 Launch 独立记录储备与费用" },
          { title: "转账保持锁定", detail: "Curve 阶段限制绕过曲线直接转移" },
          { title: "毕业后解锁", detail: "成功进入 CLOB 后恢复正常资产流转" },
        ],
      },
    ],
    rules: [
      { label: "Template", value: "经济参数来自治理启用模板" },
      { label: "Supply", value: "固定供应量，无后续任意增发" },
      { label: "Market", value: "创建后先进入 Bonding Curve，不直接进入 CLOB" },
    ],
    action: "meme",
    actionLabel: "进入 Meme Launch",
  },
  {
    id: "meme-curve",
    track: "meme",
    index: "02",
    title: "Meme 曲线交易",
    eyebrow: "Exact-in Bonding Curve · Wallet Settlement",
    summary: "Curve 买卖直接使用个人钱包中的 APT 或 Meme，不需要先充值 Trading Vault。报价根据实时储备计算，交易使用最低收到数量和 10 分钟 deadline 进行链上保护。",
    lanes: [
      {
        label: "买入 Buy",
        tone: "green",
        steps: [
          { title: "输入 APT 数量", detail: "固定投入钱包中的 APT" },
          { title: "读取实时 Curve Quote", detail: "展示预计 Meme 输出、费用和价格影响" },
          { title: "设置最低收到", detail: "按选择的滑点计算 minimum output" },
          { title: "签名并收到 Meme", detail: "储备、费用、进度和余额原子更新" },
        ],
      },
      {
        label: "卖出 Sell",
        tone: "blue",
        steps: [
          { title: "输入 Meme 数量", detail: "固定投入钱包中的 Meme" },
          { title: "读取 APT 报价", detail: "按当前曲线储备计算可收到 APT" },
          { title: "检查滑点与 deadline", detail: "结果低于 minimum output 时整笔回滚" },
          { title: "签名并收到 APT", detail: "Curve 库存增加，真实 APT 储备减少" },
        ],
      },
      {
        label: "毕业进度",
        tone: "gold",
        steps: [
          { title: "真实 APT 储备增长", detail: "买入推动 Graduation progress" },
          { title: "达到模板阈值", detail: "状态切换为 Buy paused" },
          { title: "卖出仍可使用", detail: "毕业完成前保留用户退出路径" },
          { title: "等待或触发毕业", detail: "任何账户都可调用 permissionless graduation" },
        ],
      },
    ],
    rules: [
      { label: "Funds", value: "Curve 使用 Wallet 余额，不使用 Trading Vault" },
      { label: "Protection", value: "Minimum output + transaction deadline" },
      { label: "Fees", value: "协议费与创建者费用分开记账" },
    ],
    action: "meme",
    actionLabel: "浏览 Curve 市场",
  },
  {
    id: "meme-graduation",
    track: "meme",
    index: "03",
    title: "毕业到 CLOB",
    eyebrow: "Permissionless · Atomic Liquidity Migration",
    summary: "达到 APT 阈值后，任何账户都可以触发毕业。合约在同一交易内创建 Meme/APT 市场、迁移剩余流动性并放置双边初始订单；任一步失败都会整体回滚。",
    lanes: [
      {
        label: "触发 Graduation",
        tone: "gold",
        steps: [
          { title: "达到 APT 阈值", detail: "新买入暂停，Launch 等待毕业" },
          { title: "Permissionless 调用", detail: "不依赖创建者或管理员在线" },
          { title: "校验模板与资产", detail: "检查精度、储备和 Adapter 授权" },
          { title: "开始原子迁移", detail: "失败时 Curve 与 CLOB 状态全部回滚" },
        ],
      },
      {
        label: "进入订单簿",
        tone: "purple",
        steps: [
          { title: "创建 Meme / APT Market", detail: "使用模板定义的 tick、lot 和 fee" },
          { title: "迁移毕业流动性", detail: "剩余 Meme 与 APT 进入 Trading Vault" },
          { title: "放置双边订单梯度", detail: "初始化 Bid / Ask 深度与价格发现" },
          { title: "切换为 CLOB Active", detail: "Curve 关闭，用户进入普通交易终端" },
        ],
      },
    ],
    rules: [
      { label: "Atomic", value: "市场、流动性和订单必须同时成功" },
      { label: "Liquidity", value: "毕业流动性锁定并用于初始订单簿深度" },
      { label: "Next", value: "毕业后使用 Swap、Maker 和 Trading Vault" },
    ],
    action: "meme",
    actionLabel: "查看毕业状态",
  },
];

const onboarding = [
  { index: "1", title: "连接钱包", detail: "Wallet Extension 或 Web Wallet" },
  { index: "2", title: "选择产品路径", detail: "CLOB 订单簿或 Meme Bonding Curve" },
  { index: "3", title: "准备交易资产", detail: "CLOB 充值 Vault；Curve 使用 Wallet" },
  { index: "4", title: "发起链上交易", detail: "Swap、Maker 或 Meme Curve 买卖" },
  { index: "5", title: "管理后续状态", detail: "成交、撤单、提现或等待毕业" },
];

export function TradingGuide({
  network,
  hasMarket,
  onWallet,
  onFaucet,
  onFund,
  onLaunch,
  onTrade,
  onMeme,
}: {
  network: NetworkName;
  hasMarket: boolean;
  onWallet: () => void;
  onFaucet: () => void;
  onFund: () => void;
  onLaunch: () => void;
  onTrade: () => void;
  onMeme: () => void;
}) {
  const [selected, setSelected] = useState<WorkflowId>("vault");
  const workflow = workflows.find((item) => item.id === selected)!;
  const track = workflow.track;
  const visibleWorkflows = workflows.filter((item) => item.track === track);

  function runWorkflowAction() {
    if (workflow.action === "fund") onFund();
    else if (workflow.action === "launch") onLaunch();
    else if (workflow.action === "trade") onTrade();
    else onMeme();
  }

  return <main className="guide-page">
    <header className="guide-header">
      <div><span className="guide-kicker">GETTING STARTED · {network.toUpperCase()}</span><h1>从资产准备到 CLOB 与 Meme 交易</h1><p>理解订单簿交易与 Meme 发射的资金路径、状态变化和链上保护，然后从任意一步直接进入操作。</p></div>
      <div className="guide-header-actions">
        <button className="button secondary" type="button" onClick={onWallet}>连接钱包</button>
        {network === "local" && <button className="button secondary" type="button" onClick={onFaucet}>领取测试资产</button>}
        <button className="button secondary" type="button" onClick={onMeme}>Meme Launch</button>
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
        <button type="button" onClick={onMeme}><span>05</span><strong>Meme Launch</strong><small>发射、曲线交易与毕业</small></button>
      </div>
    </section>

    <section className="guide-workflows" aria-labelledby="workflow-title">
      <div className="guide-section-heading guide-workflow-heading">
        <div><span>BUSINESS FLOWS</span><h2 id="workflow-title">核心业务流程</h2></div>
        <div className="guide-track-tabs" role="group" aria-label="Guide product">
          <button type="button" className={track === "clob" ? "active" : ""} aria-pressed={track === "clob"} onClick={() => setSelected("vault")}>CLOB Trading</button>
          <button type="button" className={track === "meme" ? "active meme" : ""} aria-pressed={track === "meme"} onClick={() => setSelected("meme-launch")}>Meme Launch</button>
        </div>
      </div>
      <div className={`guide-workflow-layout track-${track}`}>
        <nav className="guide-workflow-nav" aria-label="业务流程">
          {visibleWorkflows.map((item) => <button key={item.id} className={item.id === selected ? "active" : ""} type="button" onClick={() => setSelected(item.id)}><span>{item.index}</span><div><strong>{item.title}</strong><small>{item.eyebrow}</small></div></button>)}
        </nav>
        <article className="guide-workflow-detail">
          <header><div><span>{workflow.eyebrow}</span><h2>{workflow.title}</h2><p>{workflow.summary}</p></div><button className="button secondary" type="button" disabled={!hasMarket && (workflow.action === "fund" || workflow.action === "trade")} onClick={runWorkflowAction}>{workflow.actionLabel}</button></header>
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
      <GuideComparison track={track} />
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

function GuideComparison({ track }: { track: GuideTrack }) {
  if (track === "meme") {
    return <>
      <div className="guide-section-heading"><div><span>CURVE TO CLOB</span><h2 id="compare-title">Meme 如何从曲线进入订单簿</h2></div></div>
      <div className="trade-compare-table meme-compare">
        <div className="trade-compare-row heading"><span>维度</span><span>Curve Phase</span><span>Graduated CLOB</span></div>
        <div className="trade-compare-row"><strong>资金来源</strong><span>直接使用 Wallet APT / Meme</span><span>用户交易资金进入 Trading Vault</span></div>
        <div className="trade-compare-row"><strong>价格发现</strong><span>根据虚拟与真实储备的 Bonding Curve</span><span>根据 Bid / Ask 深度的订单簿</span></div>
        <div className="trade-compare-row"><strong>交易方式</strong><span>Exact-in Buy / Sell</span><span>IOC Swap 或 GTC Maker Order</span></div>
        <div className="trade-compare-row"><strong>链上保护</strong><span>Minimum output + deadline</span><span>Limit price + 最低收到 / 最大支付</span></div>
        <div className="trade-compare-row"><strong>阶段切换</strong><span>APT 储备达到模板毕业阈值</span><span>原子迁移后永久关闭 Curve 交易</span></div>
      </div>
    </>;
  }

  return <>
    <div className="guide-section-heading"><div><span>SWAP VS MAKER</span><h2 id="compare-title">如何选择交易类型</h2></div></div>
    <div className="trade-compare-table">
      <div className="trade-compare-row heading"><span>维度</span><span>Swap</span><span>Maker Order</span></div>
      <div className="trade-compare-row"><strong>目标</strong><span>立即使用现有流动性成交</span><span>在指定价格提供流动性</span></div>
      <div className="trade-compare-row"><strong>订单生命周期</strong><span>IOC，未成交部分立即取消</span><span>GTC，保留到成交或主动撤单</span></div>
      <div className="trade-compare-row"><strong>价格保护</strong><span>限价 + 最低收到 / 最大支付</span><span>限价；POST_ONLY 防止意外吃单</span></div>
      <div className="trade-compare-row"><strong>资金状态</strong><span>成交时从 Vault 结算</span><span>挂单期间进入 Reserved</span></div>
    </div>
  </>;
}
