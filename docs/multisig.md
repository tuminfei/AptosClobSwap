# Aptos 原生多签部署与资金管理

本文给出 Aptos CLOB Swap 的第一阶段多签方案。目标是用最少的新代码消除
Package 管理员和协议资金由单一私钥控制的风险。

方案直接使用 Aptos Framework 的 `0x1::multisig_account`，不新增自定义多签
Move 合约：

- 5 个独立 Owner，执行门槛为 3 个批准，即 `3/5`。
- 一个多签地址同时作为 Move Package Publisher、协议管理员和 Treasury。
- 所有发布、升级、暂停、授权、协议费领取和 Treasury 支出都通过多签提案执行。
- 用户 Trading Vault 资金、挂单抵押、Creator Fee 和 Meme 毕业流动性不属于
  Treasury，不能被多签归集。

这是最简单的可落地方案。它暂不提供按操作类型区分门槛、链上日限额或延时执行；
这些能力可以在第二阶段通过拆分 Upgrade/Treasury 多签或增加 Treasury Policy
模块实现。

## 1. 最小架构

```mermaid
flowchart TD
  O1["Owner 1"] --> M["Aptos Native Multisig<br/>3 of 5"]
  O2["Owner 2"] --> M
  O3["Owner 3"] --> M
  O4["Owner 4"] --> M
  O5["Owner 5"] --> M

  M --> P["AptosClobSwap Package<br/>Publisher and Upgrade Authority"]
  M --> A["Protocol Admin<br/>pause, template, integrator"]
  M --> T["Treasury<br/>protocol fees and operating reserves"]

  U["User Wallet"] --> V["Trading Vault<br/>user available and reserved funds"]
  L["Meme Launch Controller"] --> G["Curve reserves and graduation liquidity"]
  V -. "not treasury funds" .-> T
  G -. "not treasury funds" .-> T
```

首次发布时，`init_module(publisher: &signer)` 收到多签账户 signer，因此当前
`swap_market_registry`、`meme_config` 和 `meme_market_adapter` 保存的管理员地址
都会是多签地址。当前合约没有管理员迁移入口，所以全新网络应直接从多签地址首次
发布，不应先用个人账户发布后再尝试迁移。

## 2. Owner 与密钥要求

建议 5 个 Owner 分别由不同人员、设备或组织角色持有：

| Owner | 建议角色 | 密钥要求 |
| --- | --- | --- |
| Owner 1 | 协议负责人 | 硬件钱包或隔离签名机 |
| Owner 2 | 合约负责人 | 独立设备 |
| Owner 3 | 安全负责人 | 独立设备 |
| Owner 4 | 财务负责人 | 独立设备 |
| Owner 5 | 应急恢复负责人 | 冷备设备 |

必须遵守：

- Owner 私钥不得进入服务器、Bot、CI、Docker Secret、浏览器 Web Wallet 或 Git。
- 5 个 Owner 不得由同一助记词派生并保存在同一设备。
- 每个 Owner 普通账户保留少量 APT，用于提交提案、批准和执行交易的 Gas。
- Owner 地址和恢复流程由至少两人线下复核，并定期做可用性演练。
- 最简单阶段一次只保留一个待执行提案，避免 CLI 按多签序号顺序执行时选错交易。

`3/5` 可以容忍最多 2 个 Owner 暂时不可用，但 3 个 Owner 被攻破仍可升级合约或
转移 Treasury 资金。多签降低单点风险，不能替代代码审计、发布证据和职责分离。

## 3. 创建 3/5 多签账户

以下示例使用 Devnet。先为 5 个 Owner 分别创建 Aptos CLI Profile，并核对它们
连接的是同一条链：

```bash
cd aptos-move/aptos-clob-swap

export REST_URL="https://api.devnet.aptoslabs.com/v1"
export OWNER_2="0x..."
export OWNER_3="0x..."
export OWNER_4="0x..."
export OWNER_5="0x..."
```

由 Owner 1 创建多签。创建者会自动成为第一个 Owner：

```bash
aptos multisig create \
  --profile owner-1 \
  --url "$REST_URL" \
  --additional-owners \
    "$OWNER_2" "$OWNER_3" "$OWNER_4" "$OWNER_5" \
  --num-signatures-required 3 \
  --assume-yes
```

记录返回的多签地址：

```bash
export MULTISIG="0x..."
```

创建后，5 个 Owner 应分别通过链上资源或 Explorer 核对：

- Owner 地址集合完全一致；
- `num_signatures_required` 为 `3`；
- 多签地址与发布记录中的地址一致；
- 没有未知 Owner。

## 4. 由多签首次发布合约

### 4.1 推荐的脚本化流程

项目提供两个不托管 Owner 私钥的辅助脚本：

- `scripts/multisig-build-payload.sh` 生成 Package、管理员或 Treasury
  Entry Function Payload，并输出绑定 network、chain ID、Git commit 和
  Payload SHA-256 的 Manifest。
- `scripts/multisig-proposal.sh` 从 Manifest 执行单个 Owner 的
  `propose`、`verify`、`approve` 或 `execute` 操作。

Payload 和 Manifest 默认放在 Git 忽略的 `.multisig/`。首先构建 Package
发布 Payload：

```bash
scripts/multisig-build-payload.sh package \
  --network devnet \
  --multisig-address "$MULTISIG" \
  --output .multisig/package-publish.json
```

脚本默认拒绝从 dirty worktree 构建治理发布 Payload。只有 Localnet 临时演练
可以显式增加 `--allow-dirty`；正式 Devnet 发布必须使用已审核 commit。

Owner 1 先预览提案命令：

```bash
scripts/multisig-proposal.sh propose \
  --manifest .multisig/package-publish.manifest.json \
  --profile owner-1 \
  --profile-dir /secure/owner-1
```

预览确认后增加 `--submit` 创建提案。Owner 2 和 Owner 3 必须在各自独立设备运行
approve；脚本会先执行 `verify-proposal`，验证失败时不会提交批准：

```bash
scripts/multisig-proposal.sh approve \
  --manifest .multisig/package-publish.manifest.json \
  --sequence "$PROPOSAL_SEQUENCE" \
  --profile owner-2 \
  --profile-dir /secure/owner-2 \
  --submit
```

达到门槛后先预览，再执行：

```bash
scripts/multisig-proposal.sh execute \
  --manifest .multisig/package-publish.manifest.json \
  --sequence "$PROPOSAL_SEQUENCE" \
  --profile owner-1 \
  --profile-dir /secure/owner-1 \
  --submit
```

执行脚本会确认 Manifest 哈希、endpoint chain ID、链上 Payload、队首序号和
`0x1::multisig_account::can_be_executed`。脚本一次只处理一个 Owner 操作，
不会自动收集多个 Owner 私钥或自动凑齐 quorum。默认不传 `--submit` 时只打印
命令，不访问 Owner Profile，也不提交交易。

### 4.2 Localnet 一键演练

在 Devnet 操作前，使用一条命令执行可重复的 3/5 全流程演练：

```bash
scripts/multisig-localnet-rehearsal.sh
```

脚本会启动或复用 Localnet，在 `.localnet/multisig-rehearsal-<UTC>/` 创建 5 个
隔离测试 Owner，并依次执行：

1. 创建 Aptos 原生 3/5 多签；
2. 由多签地址首次发布完整 Move Package；
3. 开启 Meme 创建开关，验证管理员权限；
4. 从多签 Treasury 转出小额 APT；
5. 仅在 Localnet 领取 tBASE/tQUOTE，再转出小额 FA；
6. 将 Meme 创建开关恢复为关闭。

每个提案都断言 1 票和 2 票不可执行、3 票才可执行。成功后生成
`.localnet/multisig-rehearsal-<UTC>/evidence.json`，记录 Owner 公共地址、
多签地址、提案序号、Payload SHA-256、交易哈希和余额前后值，不记录私钥。
`.localnet/multisig-rehearsal-latest` 指向最近一次演练目录。

Owner 使用确定性的本地测试密钥，绝不能在 Devnet、Testnet 或 Mainnet
复用。`claim-test-assets` Payload 也会在构建阶段拒绝非 Localnet 网络。
已有 Localnet 时可传 `--no-start`；需要在构建发布 Payload 前运行 Move 测试时
传 `--run-move-tests`。

### 4.3 发布前门禁

多签不会绕过项目现有发布门禁。提交提案前仍需：

1. 固定 Git commit 和依赖版本；
2. 运行 Move 测试及离线审计准入；
3. 检查目标网络上的 `0x5` 和 `0x7` ABI；
4. 确认 Meme 创建开关在发布后保持关闭；
5. 记录源码 commit、审计证据和构建 Payload 的 SHA-256。

现有 `scripts/devnet-release.sh` 使用单个 Aptos Profile 直接签名发布，不能证明
经过多签审批。多签发布应使用本节的离线 Payload 流程；后续可将它封装为独立的
`multisig-release` 脚本。

### 4.3 手动构建发布 Payload

两个命名地址必须都指向多签地址：

```bash
mkdir -p .multisig

aptos move test \
  --package-dir . \
  --named-addresses \
    "aptos_clob_swap=$MULTISIG,aptos_meme_launch_v2=$MULTISIG"

aptos move build-publish-payload \
  --package-dir . \
  --named-addresses \
    "aptos_clob_swap=$MULTISIG,aptos_meme_launch_v2=$MULTISIG" \
  --included-artifacts none \
  --skip-fetch-latest-git-deps \
  --json-output-file .multisig/publish.json

shasum -a 256 .multisig/publish.json
```

`publish.json` 是待审批的交易 Payload。所有 Owner 应从同一个已审核 commit
独立构建并比较 SHA-256，不能只相信提案人发送的文件。

第一阶段使用完整 Payload 上链，审阅和执行最直接。如果未来 Package 超过链上
Payload 限制，再改用 `--store-hash-only` 和携带原始 Payload 的执行流程；两种
模式不能在同一提案中混用。

### 4.4 手动创建、校验和批准提案

Owner 1 创建提案。创建者会自动产生第一个批准：

```bash
aptos multisig create-transaction \
  --profile owner-1 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --json-file .multisig/publish.json \
  --assume-yes
```

保存输出中的多签 `sequence_number`：

```bash
export PROPOSAL_SEQUENCE="0"
```

Owner 2 和 Owner 3 在批准前分别校验链上提案与本地 Payload 完全一致：

```bash
aptos multisig verify-proposal \
  --profile owner-2 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --sequence-number "$PROPOSAL_SEQUENCE" \
  --json-file .multisig/publish.json

aptos multisig verify-proposal \
  --profile owner-3 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --sequence-number "$PROPOSAL_SEQUENCE" \
  --json-file .multisig/publish.json
```

校验成功后再批准：

```bash
aptos multisig approve \
  --profile owner-2 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --sequence-number "$PROPOSAL_SEQUENCE" \
  --assume-yes

aptos multisig approve \
  --profile owner-3 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --sequence-number "$PROPOSAL_SEQUENCE" \
  --assume-yes
```

达到 3 个批准后，由任一 Owner 执行当前可执行提案：

```bash
aptos multisig execute \
  --profile owner-1 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --assume-yes
```

`aptos multisig execute` 不接收提案序号，因此第一阶段应串行处理提案，并在执行前
再次确认当前待执行序号。执行后记录外层交易哈希、Package 地址、ledger version
和 Payload SHA-256。

### 4.5 发布后初始化

发布后依次验证所有模块 ABI 和管理员地址。然后用新的多签提案执行必要的管理
操作，例如授权 Meme Controller 调用 CLOB Adapter：

```bash
aptos multisig create-transaction \
  --profile owner-1 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --function-id "$MULTISIG::meme_market_adapter::set_integrator" \
  --args "address:$CONTROLLER" "bool:true" \
  --assume-yes
```

该提案仍需经过独立校验、至少 3 个批准和执行。Meme 全局创建开关应保持关闭，
直到 Devnet Canary、恢复演练和安全审批完成。

发布完成后再生成新的 `.devnet/deployment.json`，并让 API、Frontend 和 Bot
读取新的多签模块地址。旧单签地址上的状态不会自动迁移。

## 5. 合约升级流程

当前 Package 的升级策略是 `compatible`。升级仍使用与首次发布完全相同的
`build-publish-payload -> create-transaction -> verify -> approve -> execute`
流程，但必须额外确认：

- 命名地址仍为原多签地址；
- Package upgrade policy 和 ABI 兼容检查通过；
- 审核 commit、构建环境、Payload SHA-256 与外部审计证据绑定；
- 升级前保存 SQLite Projection 备份和链上 checkpoint；
- 先在 Localnet 和受限 Devnet Canary 执行同一 Payload；
- 升级后验证市场、Vault、暂停状态、Meme Controller 和 Adapter 授权。

禁止将可升级 Package 首次发布到个人地址后，仅把前端或 Treasury 指向多签；
Package 升级权仍属于原 Publisher，这不构成多签治理。

## 6. Treasury 资金边界

Treasury 可管理：

- `meme_launchpad` 已计提并由多签领取的协议费；
- 明确转入多签地址的运营 APT 或 Fungible Asset；
- DAO 或投资方明确拨付的预算；
- 未来由协议规则明确归属 Treasury 的 CLOB 手续费。

Treasury 不可管理：

- 用户钱包资产；
- 用户 Trading Vault 的 `available` 余额；
- 用户挂单的 `reserved` 抵押；
- 未领取且仍在 Launch Controller 中单独记账的 Creator Fee；
- Meme 曲线真实储备和待毕业流动性；
- 已迁移进 CLOB、用于市场深度的毕业流动性。

任何将上述用户或 Launch 资产扫入多签的升级都属于资产模型变更，必须重新审计，
不能作为普通 Treasury 操作处理。

## 7. 协议收入归集

Meme 协议费按 Launch 独立记账。多签可将某个 Launch 的协议费领取到自己的
Primary Fungible Store：

```bash
scripts/multisig-build-payload.sh claim-protocol-fee \
  --network devnet \
  --multisig-address "$MULTISIG" \
  --launch-id "$LAUNCH_ID" \
  --output ".multisig/claim-launch-$LAUNCH_ID.json"
```

也可以使用底层 Aptos CLI 直接创建提案：

```bash
aptos multisig create-transaction \
  --profile owner-1 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --function-id "$MULTISIG::meme_launchpad::claim_protocol_fee" \
  --args "u64:$LAUNCH_ID" "address:$MULTISIG" \
  --assume-yes
```

审批人必须核对 `launch_id`、收款地址和链上可领取余额。收款地址默认必须为
`$MULTISIG`；直接领取给第三方会把“收入确认”和“支出审批”合成一步，不利于审计。

建议每次归集记录：

| 字段 | 内容 |
| --- | --- |
| Proposal | 多签 sequence number |
| Source | Launch ID 或收入来源 |
| Asset | APT 或 FA Metadata 地址 |
| Expected amount | 提案前链上可领取数额 |
| Recipient | 多签 Treasury 地址 |
| Execution | 交易哈希和 ledger version |
| Reconciliation | 执行前后 Treasury 余额差 |

## 8. Treasury 支出

### 8.1 APT 支出

APT 使用 Framework 的 `0x1::aptos_account::transfer`：

```bash
scripts/multisig-build-payload.sh transfer-apt \
  --network devnet \
  --multisig-address "$MULTISIG" \
  --recipient "$RECIPIENT" \
  --amount "$AMOUNT_OCTAS" \
  --output .multisig/treasury-apt-transfer.json
```

生成并由所有审批人复核 Manifest 后，再通过 `multisig-proposal.sh` 分别执行
propose、approve 和 execute。对应的底层 Aptos CLI 命令是：

```bash
aptos multisig create-transaction \
  --profile owner-1 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --function-id "0x1::aptos_account::transfer" \
  --args "address:$RECIPIENT" "u64:$AMOUNT_OCTAS" \
  --assume-yes
```

`1 APT = 100000000 octas`。提案材料同时显示十进制 APT 和原始 octas，避免单位
错误。

### 8.2 Fungible Asset 支出

普通 FA 使用 Metadata Object 地址：

```bash
scripts/multisig-build-payload.sh transfer-fa \
  --network devnet \
  --multisig-address "$MULTISIG" \
  --metadata "$FA_METADATA" \
  --recipient "$RECIPIENT" \
  --amount "$RAW_AMOUNT" \
  --output .multisig/treasury-fa-transfer.json
```

对应的底层 Aptos CLI 命令是：

```bash
aptos multisig create-transaction \
  --profile owner-1 \
  --url "$REST_URL" \
  --multisig-address "$MULTISIG" \
  --function-id "0x1::aptos_account::transfer_fungible_assets" \
  --args \
    "address:$FA_METADATA" \
    "address:$RECIPIENT" \
    "u64:$RAW_AMOUNT" \
  --assume-yes
```

审批前必须独立核对：

- Metadata 地址、symbol 和 decimals；
- 收款地址，不使用截图或截断地址；
- 原始整数金额和 UI 金额换算；
- Treasury 可用余额；
- 支出用途、预算编号和外部凭证。

### 8.3 第一阶段运营规则

原生多签只执行 `3/5` 门槛，不会自动实现日限额。第一阶段通过操作制度约束：

- 所有收款地址先进入审核白名单；
- 设置单笔和月度预算上限；
- 超限支出要求 5 个 Owner 全部书面确认，但链上仍至少 3 个批准；
- 提案人不能作为唯一复核人；
- 每笔支出绑定预算、发票或治理决议；
- 每月对账链上余额、协议费事件和会计台账；
- 禁止通过 Bot 或无人值守服务自动批准 Treasury 提案。

需要链上强制执行限额、白名单、延时或不同门槛时，再增加受多签控制的 Treasury
Policy 模块。不要把线下 `5/5` 规则误称为链上强制门槛。

## 9. 暂停与紧急操作

发生异常时，优先停止新增风险，同时保留用户退出：

1. 提案调用 `meme_config::set_creation_enabled(false)`，停止新 Meme Launch。
2. 对受影响市场调用 `swap_market_registry::set_market_enabled(market_id, false)`。
3. 必要时调用 `meme_market_adapter::set_integrator(controller, false)` 撤销 Adapter。
4. 按现有恢复手册核对链上余额、事件和 Projection。
5. 修复通过审计、多签升级和 Canary 后再恢复开关。

最简单的 3/5 多签没有单独的低门槛 Guardian，因此紧急响应速度取决于 3 个 Owner
可用性。应维护 24x7 联系表和季度演练。若响应时间不满足业务目标，第二阶段再增加
只能暂停、不能转账或升级的独立 Guardian。

## 10. 每笔多签操作的标准记录

```mermaid
flowchart LR
  Build["构建确定性 Payload"] --> Review["独立复核地址、函数、参数和哈希"]
  Review --> Propose["Owner 1 创建提案并自动批准"]
  Propose --> Verify["Owner 2/3 本地重建并 verify-proposal"]
  Verify --> Approve["达到 3 个批准"]
  Approve --> Execute["Owner 执行"]
  Execute --> Reconcile["核对事件、余额、ABI 和服务状态"]
  Reconcile --> Archive["归档提案序号、哈希和审批证据"]
```

最小审计记录必须包含：

- 网络、chain ID、多签地址和提案序号；
- 入口函数、类型参数、参数和完整 Payload SHA-256；
- 提案目的、风险、回滚或恢复步骤；
- 5 个 Owner 的核对结果和实际批准人；
- 执行交易哈希、ledger version 和时间；
- 执行后的模块、开关、余额或事件验证结果。

## 11. 当前状态与下一步

本文完成的是可执行方案，不代表当前 Devnet 已迁移：

- 当前发布脚本仍是单签发布流程；
- 当前已发布地址不会自动获得多签控制；
- 多签 Payload、逐 Owner 提案脚本和 Localnet 一键演练脚本已经可用；
- Localnet 已真实验证 3/5 Package 发布、管理员操作、小额 APT/FA 支出以及
  每个提案的门槛状态；
- Meme 协议费领取仍需先在测试 Launch 中产生可领取费用，再补充链上演练证据；
- 生产启用前仍需独立安全审计；
- 演练通过后，在全新 Devnet 多签地址执行受限 Canary；
- 最后再将演练结果、审批记录和发布后验证固化为发布证据。

参考：

- Aptos CLI 当前仓库内置的 `aptos multisig` 和
  `aptos move build-publish-payload` 命令帮助；
- Aptos Framework `0x1::multisig_account` 与
  `0x1::aptos_account::{transfer, transfer_fungible_assets}`；
- Aptos 官方文档的
  [Package 发布 Payload](https://legacy.aptos.dev/tutorials/your-first-fungible-asset/)
  和 [Move Package 初始化/升级模型](https://legacy.aptos.dev/move/move-on-aptos/modules-on-aptos/)。
