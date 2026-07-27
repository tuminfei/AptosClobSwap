# Meme Launch V2 验收方案

## 1. 验收原则

验收以链上状态、交易结果和事件为准，前端显示不能替代合约验收。

验收分为：

1. 构建与升级兼容性。
2. 单 Package 内的模块边界。
3. 固定供应和权限。
4. 曲线数学与资产守恒。
5. 原子毕业和 CLOB 集成。
6. 暂停与故障恢复。
7. 索引、API 和前端。
8. 性能、安全和上线门禁。

任何 P0/P1 安全问题、资产不守恒、未授权市场创建或非原子毕业均直接判定验收失败。

## 2. 验收环境

每次验收记录：

- Git commit SHA。
- Aptos CLI 和 Move compiler 版本。
- Chain ID、ledger version 和 RPC URL。
- 合并后的 `AptosClobSwap` Package 地址和 upgrade policy。
- Meme Controller Object 地址。
- CLOB Adapter allowlist 状态。
- `0x5` 和 `0x7` ABI gate 输出。
- 测试参数模板完整内容。

环境顺序：

1. Move 单元测试环境。
2. Aptos Localnet。
3. 兼容 Devnet。
4. Testnet/Mainnet 仅在网络依赖 gate 通过后进入。

实现后应将以下命令固化到 CI 和发布脚本；地址由对应环境配置注入：

```bash
./target/debug/aptos move test \
  --package-dir aptos-move/aptos-clob-swap \
  --named-addresses aptos_clob_swap=<package_address>,aptos_meme_launch_v2=<package_address>

npm --prefix aptos-move/aptos-clob-swap/offchain test
npm --prefix aptos-move/aptos-clob-swap/offchain run check:network -- --network devnet
```

如果实际脚本名称或参数在实现阶段变化，验收文档和 CI 必须在同一个变更中更新。

## 3. 构建与兼容性验收

| 编号 | 场景 | 通过条件 |
|---|---|---|
| AC-BUILD-01 | 构建合并后的 CLOB Package | 无编译警告和错误 |
| AC-BUILD-02 | 检查 Meme 源码目录边界 | 模块位于 `sources/aptos_meme_launch_v2/` |
| AC-BUILD-03 | 运行 CLOB 原测试 | 全部通过，无快照或事件回归 |
| AC-BUILD-04 | 在同一次 Move test 中运行 Meme 测试 | 全部通过 |
| AC-BUILD-05 | CLOB 兼容升级检查 | 不修改旧 struct 布局、abilities 和 public 函数签名 |
| AC-BUILD-06 | 单次发布检查 | CLOB 与 Meme 模块只产生一个 Package publish |
| AC-BUILD-07 | 循环依赖检查 | CLOB 核心模块不引用 Meme 模块类型 |
| AC-BUILD-08 | 从基础 CLOB Package 兼容升级并新增 Meme 模块 | `Config` 正确创建，一次性初始化 Template/Launch Registry 后 view 均为 true |

因为变更不位于 `aptos-move/framework/`，不应产生 framework `head.mrb` 变更。如果出现该变更，必须解释并重新评审范围。

### 3.1 当前基础里程碑验证记录

验证日期：2026-07-27。当前工作树使用仓库构建的 Move CLI，避免系统旧版
Aptos CLI 无法解析本仓库新语法。

| 验证项 | 命令范围 | 结果 |
|---|---|---|
| CLOB Adapter 定向测试 | `AptosClobSwap` 的 `meme_market_adapter` | 10/10 通过 |
| 合并 Package 全量 Move 测试 | `aptos-move/aptos-clob-swap` | 99/99 通过 |
| Meme 曲线数学定向测试 | `meme_curve_math` | 10/10 通过，含 1,000 步确定性随机序列 |
| Meme 经济参数模拟 | `economic-model-v1` | 8/8 门禁通过，含 4 bid + 4 ask 初始梯度 |
| Meme 威胁模型 | `meme-v2-threat-model-v1` | 13/13 威胁域覆盖，最高残余风险 Medium |
| Meme Devnet 升级目标 | ledger `91827992` | compatible(1)，`0x5`/`0x7` ABI 38/38 门禁通过 |
| Meme 毕业数学定向测试 | `meme_graduation_math` | 4/4 通过 |
| Meme Launch 交易/毕业/治理测试 | `meme_launchpad_tests` | 24/24 通过，含 250 步双账户真实 FA 随机序列 |
| Meme 模块组全量测试 | `sources/aptos_meme_launch_v2` 与对应 tests | 纳入合并 Package 全量测试 |
| Offchain Node 测试 | `aptos-move/aptos-clob-swap/offchain` | 274/274 通过 |
| Frontend 组件测试 | `aptos-move/aptos-clob-swap/frontend` | 30/30 通过 |
| Frontend 类型检查和生产构建 | TypeScript / Vite | 通过 |
| Diff 格式检查 | 当前实现和文档变更 | 通过 |
| Framework cached package 检查 | `aptos-move/framework/cached-packages/` | 无变更 |

本记录证明 Milestone 1、Milestone 2、固定供应创建和转账状态门禁对应的
`MV2-301` 至 `MV2-306`，以及曲线报价和真实 APT FA 结算对应的
`MV2-401` 至 `MV2-409`。`BurnRef` 的未交易取消和首买销毁路径已覆盖；
`MV2-410` 已由 1,000 步曲线数学随机序列和 250 步双账户真实 FA 状态机共同
覆盖。Permissionless 原子毕业、协议 `TransferRef` 销毁、Vault 资产守恒、
4+4 初始订单、组合式自动毕业、Vault 资产错配和最后挂单失败回滚，以及毕业后
CLOB IOC 买卖/撤单/提款、暂停恢复和两类费用领取已完成验证；生产参数冻结和
上线门禁仍须完成后，生产环境才能开放 Meme 创建。

## 4. Adapter 和跨 Package 鉴权验收

| 编号 | Given / When | Then |
|---|---|---|
| AC-AUTH-01 | 未授权 signer 调用 Adapter | 交易 abort，Registry 和 Router 无新状态 |
| AC-AUTH-02 | 普通用户伪造 Controller 地址 | 无法获得 signer，调用失败 |
| AC-AUTH-03 | 管理员授权 Controller signer | 产生授权事件，view 返回已授权 |
| AC-AUTH-04 | 已授权 Controller 创建合法 Meme/APT 市场 | Registry 和 Market Engine 同时创建 |
| AC-AUTH-05 | Adapter 收到非 APT quote asset | 交易 abort |
| AC-AUTH-06 | 管理员撤销 Controller | 后续新市场创建失败，旧市场继续交易 |
| AC-AUTH-07 | 重复 pair 或非法 precision | 交易 abort，不留下 Market Engine |
| AC-AUTH-08 | 非管理员修改 allowlist | 交易 abort |

验收证据：

- 成功和失败交易 hash。
- Adapter 授权事件。
- `market_count` 和 `market_engine_exists` 前后值。

## 5. 固定供应和转账权限验收

| 编号 | 场景 | 通过条件 |
|---|---|---|
| AC-FA-01 | 创建 Meme | maximum supply 等于模板 fixed supply |
| AC-FA-02 | 创建完成 | 全部供应位于 Launch Token Store，创建者余额为 0 |
| AC-FA-03 | 搜索持久化资源 | 不存在 `MintRef` |
| AC-FA-04 | 尝试调用增发 | 不存在可调用路径或交易 abort |
| AC-FA-05 | CURVE_ACTIVE 普通转账 | 交易 abort |
| AC-FA-06 | CURVE_ACTIVE 曲线买入/卖出 | 私有 TransferRef 路径成功 |
| AC-FA-07 | CLOB_ACTIVE 普通转账 | 成功 |
| AC-FA-08 | 管理员尝试任意 force transfer | 不存在可调用路径或交易 abort |
| AC-FA-09 | 毕业成功后检查控制资源 | 协议 `TransferRef` 已销毁，只保留 Metadata 到 Launch 的关联 |
| AC-FA-10 | 未交易 Launch 取消 | 全部供应被烧毁，BurnRef 和 TransferRef 均销毁 |
| AC-FA-11 | 首笔买入成功 | BurnRef 被销毁，之后不存在协议烧毁用户资产的路径 |

资产守恒：

```text
fixed_supply
= curve token store
+ 用户所有 FA store
+ CLOB Vault physical balance
+ 其他明确记录的协议 store
```

每个测试步骤后核对总供应，不允许出现无事件解释的供应变化。`CANCELLED` 的唯一例外是取消交易中全量烧毁尚未售出的固定供应，烧毁数量必须由事件和 supply view 同时证明。

## 6. 曲线数学和交易验收

### 6.1 确定性用例

- 零输入 abort。
- 输出为零 abort。
- 超出 `u64`/`u128` 边界 abort，而不是截断。
- 同一状态和输入的 quote 与执行输出完全一致。
- 更大的有效 APT 储备对应更高的边际 Token 价格。
- 连续买入后 Token 输出递减。
- 连续卖出后 APT 输出递减。
- 买入输出和卖出支付采用对协议安全的舍入方向。
- `min_amount_out` 不满足时，余额、储备、费用和事件全部不变。
- `deadline_secs` 过期时全部不变。
- 卖出支付不得超过真实 APT 储备。

### 6.2 随机序列

对多个种子执行不少于 1,000 组随机买入、卖出和失败交易序列，逐步验证：

- 真实储备与物理 APT 余额一致。
- 虚拟储备不出现在物理余额中。
- Token 储备不为负。
- 协议费、创建者费和真实储备相互隔离。
- 失败交易不改变状态。
- 用户不能通过无外部价格变化的买卖往返获得净资产。

## 7. 状态机验收

允许转换：

```text
CREATED -> CURVE_ACTIVE
CREATED -> CANCELLED
CURVE_ACTIVE -> BUY_PAUSED -> CURVE_ACTIVE
CURVE_ACTIVE -> GRADUATING -> CLOB_ACTIVE
CURVE_ACTIVE/BUY_PAUSED -> EMERGENCY_PAUSED
EMERGENCY_PAUSED -> CURVE_ACTIVE/BUY_PAUSED
```

验收要求：

- 其他转换全部 abort。
- 发生首笔交易后不能取消。
- `BUY_PAUSED` 阻止买入但允许卖出。
- 只有多签应急入口可以进入 `EMERGENCY_PAUSED`。
- 应急恢复必须回到进入应急状态前的精确状态，不能解除原有管理员暂停。
- 每次状态变化只有一个对应事件，事件前后状态正确。
- `CLOB_ACTIVE` 和 `CANCELLED` 是终态。

## 8. 毕业和 CLOB 集成验收

### 8.1 成功路径

执行：

1. 创建 Meme。
2. 至少两个独立账户完成多笔买卖。
3. 最后一笔买入跨越真实 APT 毕业阈值。
4. 自动创建 CLOB 市场。
5. 迁移真实 APT 和剩余 Meme。
6. 创建 4 bid + 4 ask POST_ONLY 订单。
7. 在新市场执行 IOC 买入和卖出。
8. 取消一个协议订单并验证 reserve 释放。
9. 普通用户将 CLOB Vault 可用余额提回钱包。

通过条件：

- 只有一个 `market_id`。
- `market_engine_exists(market_id) == true`。
- 曲线交易关闭。
- 普通 FA 转账开放。
- 初始订单不交叉并满足 tick/lot。
- bid reserve 总和不超过迁入 APT。
- ask reserve 总和不超过迁入 Meme。
- CLOB 成交、费用、Vault 和用户余额满足现有清算不变量。
- `MemeGraduated` 与 CLOB `MarketCreated`、`MarketEngineCreated` 可通过 `market_id` 关联。

### 8.2 原子失败注入

分别注入：

- Adapter 未授权。
- 非法 tick/lot。
- 重复市场。
- Vault 入金失败。
- 初始订单数组非法。
- POST_ONLY 订单将立即成交。
- Gas 不足或受控的最后步骤 abort。

每个失败场景必须满足：

```text
status 仍为 CURVE_ACTIVE 或 BUY_PAUSED
market_id 为空
Registry market_count 不变
Market Engine 不存在
曲线储备未迁移
Vault 无新增余额
无毕业或 CLOB 成功事件
```

### 8.3 重放和并发

- 两个账户同时尝试毕业，最多一个成功。
- 成功毕业后再次调用 `graduate` 必须 abort。
- 自动毕业失败后，修复外部条件并调用 permissionless `graduate` 可以成功。

## 9. 费用和锁定流动性验收

- 每笔曲线交易的总费用等于协议费加创建者费。
- 费用不计入毕业阈值。
- 未毕业时创建者不能领取费用。
- 毕业后创建者只能领取记录的创建者费用。
- 协议只能领取记录的协议费用。
- 创建者、管理员、keeper 均不能从毕业做市余额执行普通提款。
- 订单取消释放的资产仍归 Launch Object 的锁定 Vault 余额。
- 再平衡不得将库存转给外部地址。
- 毕业后协议不存在可以强制转移用户 Meme 的 `TransferRef`。

## 10. 索引、API 和前端验收

### 10.1 索引

- 从 genesis/部署版本重放后，Launch 数量、状态、储备、费用和 market ID 与链上 view 一致。
- 重复消费相同 `(transaction_version, event_index)` 不产生重复记录。
- 服务中断后从 checkpoint 恢复不丢事件。
- 毕业交易中的 Meme 和 CLOB 事件正确关联。

### 10.2 API

- 所有金额以十进制整数字符串返回。
- quote 响应包含 ledger version 或明确的新鲜度信息。
- 不存在的 Launch、非法地址、非法金额和非法 limit 返回稳定错误码。
- 暂停和毕业状态在 API 中可见。

### 10.3 前端

- 创建页面不允许绕过模板提交任意经济参数。
- 买卖确认明确显示输入、最小输出、手续费和毕业进度。
- 报价过期后禁止直接提交旧报价。
- 交易确认后先显示链上结果，再等待索引投影更新。
- 毕业后自动进入正确的 CLOB market。
- 风险提示明确说明曲线价格、流动性、零预挖和转账限制。

## 11. 性能和 Gas 验收

记录以下交易的 Gas：

- 创建 Meme。
- 普通买入。
- 普通卖出。
- 自动毕业，包括 8 个初始订单。
- permissionless 毕业。
- 毕业后 CLOB IOC 交易。

发布门槛：

- 所有交易低于目标网络最大交易 Gas。
- 自动毕业在目标限制下至少保留 30% Gas 余量。
- 普通买卖不会因为 Launch 数量增加而线性扫描全局列表。
- 每笔买卖只写当前 Launch Object、必要的 FA store 和费用状态。
- 如果 8 个初始订单不能满足 Gas 余量，减少首笔订单数量，而不是提高无界上限。

## 12. 安全和发布门禁

发布前必须满足：

- TransferRef、MintRef、Controller ExtendRef 和 Adapter 鉴权完成独立审计。
- 曲线数学和毕业原子性完成独立审计。
- 所有 P0/P1 问题关闭。
- 未关闭 P2 有书面风险接受和缓解措施。
- CLOB 原安全不变量测试全部通过。
- Devnet canary 至少覆盖创建、买卖、暂停、毕业、CLOB 成交、撤销授权和索引重建。
- 部署字节码 digest 与审计版本一致。
- CLOB Adapter 只授权预期 Controller Object 地址。
- 网络 ABI gate 通过；不得绕过缺失 `0x7` 模块的检查。

自动化部署门禁：

```bash
# Localnet：先完成既有 CLOB Localnet 部署，再使用经过评审的显式参数文件。
./scripts/meme-v2-deploy.sh \
  --network local \
  --config /absolute/path/to/reviewed-meme-v2.json

# 仅核对现有 Devnet 部署，不提交交易；创建默认必须为关闭。
./scripts/meme-v2-deploy.sh \
  --network devnet \
  --check-only \
  --config /absolute/path/to/reviewed-meme-v2.json \
  --chain-id <expected-chain-id> \
  --clob-address <package-address> \
  --controller-address <controller-object-address>
```

参数文件字段结构见 `config/meme-v2.schema.example.json`。所有整数必须写成
十进制字符串，脚本不提供生产经济参数默认值。`--enable-creation` 只能在
ABI、初始化、Controller 授权和模板门禁全部通过后执行；没有该参数时，脚本
会主动关闭全局创建开关。

## 13. 最终验收记录

最终发布记录至少包含：

| 项目 | 证据 |
|---|---|
| 代码版本 | Git commit SHA |
| 审计版本 | 审计报告和 bytecode/source digest |
| Package 地址 | 合并后的 CLOB/Meme 地址 |
| Controller | Object 地址和授权交易 |
| 网络 | Chain ID 和 ABI gate 输出 |
| 自动化测试 | 测试日志和通过数量 |
| Gas | 各入口实测结果 |
| E2E | 完整链上交易 hash 列表 |
| 索引一致性 | 链上 view 与数据库对账结果 |
| 发布审批 | 合约、安全、后端、前端负责人签署 |
