# Meme Launch V2 单 Package 模块化落地方案

## 1. 结论

Meme 相关功能放入 `AptosClobSwap` Move Package 下的独立源码目录，
使用 `aptos_meme_launch_v2::*` 模块命名空间保持逻辑边界。CLOB 和 Meme
模块由同一份 `Move.toml` 编译，并发布到同一个 Package 地址。

Meme 模块组负责：

- 固定供应 Meme FA 创建。
- 发射期转账限制。
- Bonding Curve 买卖和报价。
- 发射手续费和真实/虚拟储备核算。
- 发射状态机、暂停和取消。
- 达标后的原子毕业。
- 毕业储备的锁定和初始 CLOB 做市。
- Meme 专用事件、视图和治理参数。

`meme_market_adapter` 是 Meme 模块组与 CLOB 核心模块之间的窄接口。它验证
受信任的 Meme 集成 signer，并在同一笔交易中调用 Package 内已有的
package-only 市场注册和 Market Engine 初始化函数：

- `swap_market_registry::create_market_for_published_token`
- `swap_router::initialize_published_market`

两个模块组处于同一个 Move Package，因此可以保留 `public(package)` 边界，
无需将敏感接口扩大为任意外部 Package 可调用的 `public`。

### 当前实现状态

基础里程碑已经落地：

- CLOB `meme_market_adapter`、可撤销 integrator allowlist 和市场原子初始化。
- 独立 `aptos_meme_launch_v2::*` 模块组、不可转移 Controller Object 和默认关闭创建。
- Meme 状态常量、合法状态转换检查和稳定事件结构。
- Launch Registry、Controller 派生的确定性 Launch Object、Launch 派生的
  Metadata Object 和双向地址映射。
- 管理员维护且默认为空的参数模板 Registry；测试参数不作为生产默认模板。
- 固定 `maximum_supply`、一次性全量铸造、创建者零余额且不持久化 `MintRef`。
- 私有 `TransferRef`/临时 `BurnRef` 和 Dispatchable withdraw hook：毕业前
  禁止普通转账，进入 `CLOB_ACTIVE` 后开放。
- 常数乘积曲线的买卖报价、checked 数学、手续费拆分、滑点和 deadline。
- 使用真实 APT FA 完成曲线买卖；真实储备位于 Launch 主存储，费用位于
  Controller 费用存储，链上余额和账面余额分别验收。
- 曲线数学完成 1,000 步确定性随机序列；真实 FA 完成 250 步双账户随机
  买卖，并逐步验证 APT/Meme 总量、储备、费用和固定供应不变量。
- 首笔买入销毁 `BurnRef`；未交易取消烧毁全部供应并销毁协议
  `BurnRef`/`TransferRef`。
- 独立毕业数学将曲线边际价格转换为 CLOB fixed-point price，并生成严格
  tick/lot 对齐、互不交叉的 4 bid + 4 ask。
- Permissionless `graduate` 在单笔交易中创建市场、迁移真实 APT 和剩余
  Meme、锁入 Launch Object 所有的 CLOB Vault、创建初始 POST_ONLY 订单，
  最后销毁协议 `TransferRef` 并进入 `CLOB_ACTIVE`。
- 可选 `buy_exact_in_and_graduate` 将阈值买入和毕业组合为一笔原子交易；
  Adapter 或挂单失败时买入也一并回滚，独立 `graduate` 仍作为可重试路径。
- `GraduationState` 保存 `market_id`、anchor price、迁移流动性、确定性
  client order ID 数量和锁定状态。
- 毕业后的真实 CLOB IOC 买卖、用户 Vault 提款，以及取消初始订单后锁定余额
  释放均已有端到端覆盖。
- 管理员买入暂停保持卖出开放；应急暂停同时阻止买卖，并通过 sidecar 精确恢复
  到暂停前的 `CURVE_ACTIVE` 或 `BUY_PAUSED`。
- 毕业后创建者可领取本 Launch 记录的创建者费；管理员可领取协议费到指定非零
  地址。两者都从 Controller Fee Vault 支付，不触碰曲线储备或毕业做市库存。

生产经济参数冻结仍未完成，因此生产环境仍不得启用全局创建开关。

## 2. 设计目标和非目标

### 2.1 设计目标

- Meme 创建者没有预挖和后续增发能力。
- 发射期使用曲线完成冷启动，毕业后复用现有 CLOB 撮合、Vault 和清算。
- 毕业必须原子完成，不允许出现已解冻但市场未创建、储备已迁移但订单未建立等半完成状态。
- Meme 模块组可以独立审计和暂停；升级时与 CLOB 模块一起发布，不扩大 CLOB 清算层的调用接口。
- 原有普通 Token Launch、市场、订单和 Vault 余额不迁移、不改变语义。
- 链上事件足够让索引服务完全重建 Meme 发射状态。

### 2.2 非目标

- 不将存量 `token_factory` Token 转换成“公平发射 Meme”。
- 不修改 `0x5` 的订单类型和撮合语义。
- 不修改 `0x7` Market 和 Order Book 实现。
- V2 首版不实现多跳路由、杠杆、做市商返佣和跨市场保证金。
- V2 首版不允许 keeper 自由指定协议库存的挂单价格。

## 3. Package 和模块依赖关系

```mermaid
flowchart LR
  User["用户 / 创建者 / Keeper"] --> Meme["aptos_meme_launch_v2::*"]
  Meme --> FA["Aptos Framework<br/>Fungible Asset / Object"]
  Meme --> Adapter["AptosClobSwap<br/>meme_market_adapter"]
  Adapter --> Registry["swap_market_registry"]
  Adapter --> Router["swap_router<br/>Market Engine 初始化"]
  Meme --> Vault["swap_vault<br/>毕业储备入金"]
  Meme --> Orders["swap_router<br/>POST_ONLY 初始挂单"]
  Orders --> Experimental["0x7 Market / Order Book"]
  Experimental --> Trading["0x5 Trading Types"]
  Experimental --> Clearing["swap_clearinghouse"]
  Clearing --> Vault
```

同一 Package 内的模块依赖必须保持单向：

```text
aptos_meme_launch_v2::* -> aptos_clob_swap::* -> AptosExperimental/AptosTrading
```

核心 CLOB 模块不引用 Meme 模块定义的类型，从而避免循环依赖。

目录：

```text
aptos-move/aptos-clob-swap/
├── Move.toml
├── sources/
│   ├── meme_market_adapter.move
│   ├── swap_*.move
│   └── aptos_meme_launch_v2/
│       ├── meme_config.move
│       ├── meme_curve_math.move
│       ├── meme_events.move
│       ├── meme_graduation_math.move
│       ├── meme_launchpad.move
│       ├── meme_registry.move
│       └── meme_status.move
└── tests/
    └── aptos_meme_launch_v2/
        └── meme_launchpad_tests.move
```

唯一的 `Move.toml` 显式声明两个绑定到同一发布地址的命名地址：

```toml
[package]
name = "AptosClobSwap"
version = "0.1.0"
upgrade_policy = "compatible"

[addresses]
aptos_meme_launch_v2 = "_"
aptos_clob_swap = "_"

[dependencies]
AptosFramework = { local = "../framework/aptos-framework" }
AptosTrading = { local = "../framework/aptos-trading" }
AptosExperimental = { local = "../framework/aptos-experimental" }
```

编译和发布时必须同时传入
`aptos_clob_swap=<address>,aptos_meme_launch_v2=<address>`，且两个值相同。

## 4. CLOB 集成桥

### 4.1 新增模块

在 `AptosClobSwap` 中新增 `meme_market_adapter.move`：

```move
struct AdapterState has key {
    admin: address,
    authorized_integrators: Table<address, bool>,
}
```

对外接口建议为：

```move
public entry fun set_integrator(
    admin: &signer,
    integrator: address,
    enabled: bool,
)

public fun create_and_initialize_market(
    integrator: &signer,
    market_creator: &signer,
    base_asset: Object<Metadata>,
    quote_asset: Object<Metadata>,
    price_scale: u64,
    size_scale: u64,
    tick_size: u64,
    lot_size: u64,
    taker_fee_bps: u64,
): u64
```

`create_and_initialize_market` 必须：

1. 校验 `integrator` 地址在 allowlist 中。
2. 限制 quote asset 为 Aptos FA。
3. 复用 Registry 的重复市场、精度和手续费检查。
4. 调用 `create_market_for_published_token`。
5. 调用 `initialize_published_market`。
6. 返回 `market_id`。

Meme 模块初始化时创建不可转移的 Controller Object，并私有保存 `ExtendRef`。CLOB 管理员只授权 Controller Object 地址。毕业时 Meme 模块生成 Controller signer 调用 Adapter；普通用户和外部 Package 无法伪造该 signer。

Adapter 必须支持管理员撤销集成地址。撤销后：

- 禁止创建新的毕业市场。
- 不影响已经创建的市场。
- 不冻结用户已有订单、取消和提款。

### 4.2 不采用的方案

- 不将 Registry/Router 的 package-only 函数直接改成无鉴权 `public`。
- 不让 CLOB 核心模块依赖 Meme 模块。
- 不把 CLOB publisher signer 或 Vault `ExtendRef` 交给 Meme 模块。
- 不由后台私钥账户充当唯一毕业权限。

## 5. Meme 链上数据模型

### 5.1 全局配置

`meme_config` 保存：

- 管理员或多签地址。
- 全局创建开关。
- 创建费和手续费上限。
- 可用参数模板。
- CLOB Adapter 地址和预期 CLOB Package 地址。
- Controller Object 的 `ExtendRef`。
- 初始化时由 Package publisher 创建的 withdraw hook `FunctionInfo`。

创建者只能选择经过治理批准的模板，不能自由设置虚拟储备、毕业阈值和流动性比例。

### 5.2 每个发射独立对象

每个 Meme 使用独立 Launch Object，交易只写自己的状态，避免不同 Meme 的买卖竞争同一个全局资源。

```move
struct MemeLaunch has key {
    version: u64,
    launch_id: u64,
    template_id: u64,
    creator: address,
    metadata: Object<Metadata>,
    status: u8,
    buy_pause_reason: u8,
    created_at_secs: u64,
    fixed_supply: u64,
    curve_token_reserve: u64,
    real_apt_reserve: u64,
    virtual_apt_reserve: u64,
    graduation_apt_threshold: u64,
    curve_fee_bps: u64,
    creator_fee_share_bps: u64,
    protocol_fee_balance: u64,
    creator_fee_balance: u64,
    market_id: Option<u64>,
    token_store: Object<FungibleStore>,
}
```

Launch Object 下另存 `GraduationParameters`；毕业成功后新增
`GraduationState`，记录 CLOB 参数、anchor price、迁移流动性、确定性 client
order IDs 和锁定标记。这样后续扩展毕业状态不需要修改 `MemeLaunch` 布局。

Metadata Object 下另存只允许 Meme 模块组访问的关联和控制资源：

```move
struct MemeAssetLink has key {
    launch_address: address,
}

struct MemeTransferController has key {
    transfer_ref: TransferRef,
}

struct MemeBurnController has key {
    burn_ref: BurnRef,
}
```

这些存放在 Object 地址下的资源必须按 Aptos Object 模式声明为 `ObjectGroup` resource-group member。

Dispatchable withdraw hook 通过 `MemeAssetLink` 找到 `launch_address`，再读取对应 `MemeLaunch.status`。`TransferRef` 不放入可复制的 Launch 配置，也不通过 view 或事件暴露。毕业迁移完成后删除 `MemeTransferController` 并销毁其中的协议强制转账引用；框架内部用于调用 dispatch hook 的引用不受影响。

`BurnRef` 只用于从未发生交易的 Launch 取消：取消时烧毁 Launch Store 中的全部供应；首笔买入成功时必须销毁 `MemeBurnController`，之后协议和创建者都不能烧毁用户资产。

建议状态：

| 值 | 状态 | 允许动作 |
|---:|---|---|
| 0 | `CREATED` | 首笔购买、未开盘取消 |
| 1 | `CURVE_ACTIVE` | 买入、卖出、报价 |
| 2 | `BUY_PAUSED` | 卖出、查询、管理员恢复 |
| 3 | `GRADUATING` | 仅毕业内部流程 |
| 4 | `CLOB_ACTIVE` | 自由转账和 CLOB 交易 |
| 5 | `CANCELLED` | 未发生交易时取回创建费规则下的剩余资产 |
| 6 | `EMERGENCY_PAUSED` | 仅经多签触发的严重故障状态 |

未来升级不修改 `MemeLaunch` 字段布局。新增业务状态使用新的 sidecar resource 或新版本类型。

## 6. 固定供应和转账限制

创建流程：

1. 使用协议 Controller signer 创建不可转移的 FA Metadata Object。
2. 设置 `maximum_supply = fixed_supply`。
3. 生成 `MintRef`、铸造全部供应到 Launch Object 的 Token Store。
4. 不存储 `MintRef`，在创建交易结束前销毁/丢弃。
5. 生成并私有保存 `TransferRef`。
6. 临时保存 `BurnRef`，仅允许未交易取消；首笔买入时销毁。
7. 注册 Dispatchable FA withdraw hook。

发射期：

- 普通 FA withdraw/transfer 必须失败。
- `meme_launchpad` 只能通过私有 `TransferRef` 完成曲线买卖。
- `TransferRef` 不提供任何 public getter，也不进入事件。

毕业后：

- withdraw hook 根据 `MemeLaunch.status == CLOB_ACTIVE` 放行普通转账。
- 剩余 Meme 迁出曲线 Store 后销毁协议持有的 `TransferRef`。
- 不提供管理员任意 force transfer 或重新生成 `TransferRef` 的入口。

## 7. Bonding Curve

V2 使用带虚拟 APT 储备的常数乘积曲线：

```text
effective_apt_reserve = virtual_apt_reserve + real_apt_reserve
k = effective_apt_reserve * token_reserve
```

买入：

```text
net_apt_in = apt_in - fee
token_out = floor(
    token_reserve * net_apt_in
    / (effective_apt_reserve + net_apt_in)
)
```

卖出：

```text
gross_apt_out = floor(
    effective_apt_reserve * token_in
    / (token_reserve + token_in)
)
apt_out = gross_apt_out - fee
```

约束：

- 中间计算使用 `u128`。
- 转回 `u64` 前显式检查。
- 买入输出向下取整，卖出支付向下取整。
- `gross_apt_out` 不得超过真实 APT 储备。
- 费用不能计入 `real_apt_reserve` 和毕业阈值。
- 每个交易入口必须包含 `min_amount_out` 和 `deadline_secs`。
- `quote_buy`、`quote_sell` 和实际执行共用同一数学函数。
- APT 储备统一使用 `@aptos_fungible_asset` Metadata 和 Fungible Asset/primary store 接口，不在 Meme 模块中引入 AptosCoin 与 FA 的双重记账。

当前实现中费用向下取整；创建者分成向下取整，拆分余数归协议，确保
`protocol_fee + creator_fee == total_fee`。买入的净 APT 存入 Launch 地址，
买卖手续费存入 Controller 地址的独立 APT primary store。达到毕业阈值后由
阈值原因进入 `BUY_PAUSED`；若毕业前卖出使储备重新低于阈值，只解除该类暂停，
不会误解除未来的管理员安全暂停。

真实 APT 储备达到模板配置阈值时，普通 `buy_exact_in` 先进入
`BUY_PAUSED`，随后由任意用户或 keeper 调用 permissionless
`graduate(launch_id)`。希望单笔完成的调用方使用
`buy_exact_in_and_graduate`；组合交易任一步失败时买入也回滚，但不会移除
可重试的独立毕业路径。

## 8. 原子毕业

毕业在用户或 keeper 发起的一笔交易中完成：

1. 校验状态、真实 APT 阈值和未创建 `market_id`。
2. 状态切换为 `GRADUATING`。
3. 根据曲线边际价格计算 CLOB anchor price。
4. 将 anchor price 对齐 CLOB `tick_size`，将订单大小对齐 `lot_size`。
5. 生成 Controller signer 和当前 Launch Object signer。
6. Controller signer 调用 CLOB Adapter。
7. Adapter 创建 Meme/APT Registry Market 和 Market Engine。
8. 使用协议 `TransferRef` 将剩余 Meme 提取为线性 `FungibleAsset`，Launch
   signer 同时提取真实 APT。
9. Controller signer 调用 Adapter 校验 market base/quote，并通过 CLOB
   package-only Vault 边界直接记入 Launch Object 的 Vault 余额，避免
   Dispatchable withdraw hook 重入 Meme 模块。
10. Launch signer 调用 `swap_router::place_limit_orders_batch` 创建初始
    POST_ONLY 订单。
11. 删除 `MemeTransferController` 并销毁协议 `TransferRef`。
12. 保存 `market_id`、确定性 client order IDs 和流动性锁定状态。
13. 状态切换为 `CLOB_ACTIVE`，使普通 FA withdraw/transfer 开放。
14. 发出 `MemeGraduated`。

Move 交易的原子性保证任一步 abort 时，状态、市场创建、储备迁移、Vault 余额、订单和事件全部回滚。

V2 首版建议建立 4 个 bid 和 4 个 ask：

- bid 全部低于 anchor price。
- ask 全部高于 anchor price。
- 总挂单储备不得超过迁入 Vault 的对应资产。
- 保留一部分 available buffer 处理舍入和后续再平衡。
- 做市余额由 Launch Object 控制，创建者和管理员不能提款。

## 9. 费用和治理

建议费用分账：

- 创建费：协议收入，用于防垃圾发射。
- 曲线协议费：交易时独立累计。
- 创建者费：交易时独立累计，只有成功毕业后才能领取。
- 毕业流动性：不属于协议费或创建者费，永久或按治理确定的长期锁定规则用于 CLOB 做市。
- CLOB taker fee：V2 首版保持现有 Clearinghouse 语义，不增加 Meme 创建者分成。

治理要求：

- 参数模板更新只影响新 Launch。
- 旧 Launch 的供应、虚拟储备、阈值和费用不可被管理员修改。
- 普通暂停只停止买入，保留卖出。
- `EMERGENCY_PAUSED` 需要多签并产生完整事件；恢复时必须回到进入应急状态前
  的精确状态。
- 管理员暂停只使用治理 signer；生产部署应将管理员地址配置为多签。
- CLOB Adapter allowlist 的增加、撤销必须发出事件。

## 10. 事件和索引契约

新增 append-only 事件：

- `MemeCreated`
- `CurveTrade`
- `LaunchStatusChanged`
- `LaunchFeeCollected`
- `GraduationStarted`
- `MemeGraduated`
- `CreatorFeeClaimed`
- `ProtocolFeeClaimed`
- `IntegratorAuthorizationChanged`（位于 CLOB Adapter）

`CurveTrade` 至少包含：

- `launch_id`
- `metadata`
- `trader`
- `is_buy`
- `amount_in`
- `amount_out`
- `fee_amount`
- `token_reserve_after`
- `real_apt_reserve_after`
- `virtual_apt_reserve`

`MemeGraduated` 至少包含：

- `launch_id`
- `metadata`
- `market_id`
- `anchor_price`
- `apt_liquidity`
- `token_liquidity`
- `bid_order_count`
- `ask_order_count`

## 11. 前端和索引服务

索引服务新增：

- `meme_launches`
- `meme_curve_trades`
- `meme_status_history`
- `meme_fee_claims`
- `meme_graduations`

API 新增：

- `GET /v1/memes`
- `GET /v1/memes/:launchId`
- `GET /v1/memes/:launchId/quote`
- `GET /v1/memes/:launchId/trades`
- `GET /v1/memes/:launchId/progress`

前端新增：

- Meme 列表、搜索和状态筛选。
- 创建页面，仅允许选择治理模板。
- 曲线买卖、滑点、截止时间和毕业进度。
- 固定供应、零预挖、转账限制和风险说明。
- 毕业后自动跳转到现有 CLOB 市场页面。

排行榜、热度、持有人数量和 King of the Hill 等玩法由事件投影计算，不进入结算关键路径。

## 12. 升级和部署

### 12.1 CLOB Package

- 查询目标链上 `AptosClobSwap` 的实际 upgrade policy。
- 通过兼容升级新增 Adapter 模块，不修改现有资源布局和 public 函数签名。
- 发布后检查 Adapter 是否初始化；部署流程不得假设修改旧模块的 `init_module`
  会在升级时执行。新增模块的 `init_module` 未产生 `AdapterState` 时，由原
  CLOB publisher 调用一次性 `meme_market_adapter::initialize_adapter`；非
  publisher 和重复初始化都会失败。
- 授权 Meme Controller Object 地址前，核对链 ID、Package 地址和 Controller 地址。

如果现有 CLOB Package 是 immutable，则必须将合并后的 Package 发布到新的
CLOB V2 地址，不能向旧地址追加 Meme 模块。

### 12.2 Meme 模块组

- 与 CLOB 使用同一发布地址和 publisher。
- 首次发布后创建 Controller Object。
- 默认关闭新建 Launch。
- CLOB 管理员授权 Controller 地址。
- 验证一次端到端毕业后再开放创建入口。

从只包含基础 `Config` 的早期版本做兼容升级时，不修改 `Config` 字段布局。
模板和 Launch Registry 使用新增的 sidecar resource；升级交易发布完成后，由原
Package 管理员依次调用：

1. `meme_config::initialize_templates`
2. `meme_config::initialize_graduation_templates`
3. `meme_registry::initialize_registry`

三个入口均为一次性操作，重复调用会失败。发布脚本随后必须验证
`templates_initialized()`、`graduation_templates_initialized()`、
`meme_registry::initialized()`，再写入生产模板；不得依赖升级时重新执行
`init_module`。

仓库的 `scripts/meme-v2-deploy.sh` 复用 CLOB publisher profile。脚本先运行
`0x5`/`0x7` 网络依赖检查，再对合并 Package 执行一次编译、测试和发布，
关闭创建、完成 Controller 授权和模板写入，最后调用
`check-meme-v2-deployment.js` 验证单一 Package 地址、ABI 和链上状态。
生产参数必须来自显式 JSON，脚本无默认模板。

### 12.3 网络限制

当前 CLOB 依赖 `0x7` Market 模块。部署前必须运行仓库已有网络 ABI gate。合并 Package 可以在 Localnet 和兼容 Devnet 验证；Testnet/Mainnet 必须等所需 `0x7` 模块可用，或单独实施 CLOB 市场层替换项目。

本方案不修改 `aptos-move/framework/` 下的 Move 源码，因此不触发 framework cached package 重建要求。
