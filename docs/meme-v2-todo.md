# Meme Launch V2 落地 TODO

本文档按依赖顺序拆分任务。每项完成时必须同时提交实现、测试和必要文档；不能只勾选代码完成。

## Milestone 0：决策和参数冻结

- [x] `MV2-001` 确认单 Package、独立模块目录和单向模块依赖。
  - 依赖：无。
  - 完成条件：架构评审通过，确认 CLOB 只新增 Adapter。
- [x] `MV2-002` 确认首个经济参数模板。
  - 依赖：`MV2-001`。
  - 内容：固定供应、decimals、虚拟 APT、毕业阈值、曲线费、创建费、流动性比例、tick/lot、8 档初始订单。
  - 完成条件：完成曲线模拟并保存输入、输出和边界结果。
  - 证据：`config/meme-v2.economics-v1.json` 冻结首个工程基线；
    `npm run simulate:meme-v2-economics` 使用与 Move 一致的整数舍入模拟毕业路径、
    手续费守恒、往返交易、常数乘积、阈值敏感性和 4 bid + 4 ask 初始梯度。
    确定性结果保存在 `docs/evidence/meme-v2-economics-v1.json`，说明见
    `docs/meme-v2-economics.md`。该模板仍需独立经济评审后才能用于生产。
- [x] `MV2-003` 完成威胁模型。
  - 依赖：`MV2-001`。
  - 内容：MintRef、TransferRef、Adapter signer、曲线舍入、储备、毕业原子性、管理员和 keeper。
  - 证据：`docs/evidence/meme-v2-threat-model-v1.json` 记录 13 个必需威胁域、
    资产、参与者、信任边界、风险评分、控制证据和残余风险；
    `npm run check:meme-v2-threat-model` 强制 High/Critical 固有风险具有链上与测试
    控制，并拒绝未接受的 High/Critical 残余风险。审计 manifest 和最终发布门禁
    绑定模型 SHA-256；说明和数据流见 `docs/meme-v2-threat-model.md`。
- [x] `MV2-004` 查询目标部署的 CLOB upgrade policy 和 `0x5`/`0x7` ABI。
  - 依赖：无。
  - 完成条件：保存链 ID、ledger version、Package 地址和检查结果。
  - 证据：只读命令 `npm run build:meme-v2-devnet-target-evidence` 将所有查询固定
    到同一 ledger version，读取目标 `PackageRegistry`，并保存 `0x5`/`0x7`
    必需模块的 bytecode/ABI SHA-256 与函数签名。当前快照确认 Chain ID `243`、
    ledger `91827992`、目标 Package upgrade number `1`、策略
    `compatible (1)`，38/38 检查通过且 Meme V2 尚未发布。证据见
    `docs/evidence/meme-v2-devnet-target-readiness.json`，说明见
    `docs/meme-v2-devnet-target.md`。

## Milestone 1：CLOB Adapter

- [x] `MV2-101` 新增 `meme_market_adapter.move` 和 `AdapterState`。
  - 依赖：`MV2-001`。
- [x] `MV2-102` 实现一次性初始化和管理员校验。
  - 依赖：`MV2-101`。
- [x] `MV2-103` 实现 `set_integrator` 和授权变更事件。
  - 依赖：`MV2-102`。
- [x] `MV2-104` 实现 `create_and_initialize_market`。
  - 依赖：`MV2-103`。
  - 要求：授权检查、APT quote 限制、配置检查、Registry 和 Router 原子调用。
- [x] `MV2-105` 添加 Adapter 单元测试。
  - 依赖：`MV2-104`。
  - 覆盖：未授权、已授权、撤销、非 APT quote、重复 pair、非法精度、重复初始化。
- [x] `MV2-106` 运行现有 CLOB Move 测试，确认无回归。
  - 依赖：`MV2-105`。

## Milestone 2：独立模块组基础

- [x] `MV2-201` 在 `aptos-clob-swap/Move.toml` 声明 Meme 命名地址，并创建 `sources/aptos_meme_launch_v2/`。
  - 依赖：`MV2-001`。
- [x] `MV2-202` 创建 `meme_config.move`。
  - 依赖：`MV2-201`。
  - 内容：管理员、Controller Object、全局开关、参数模板。
- [x] `MV2-203` 实现安全初始化和 `initialized` view。
  - 依赖：`MV2-202`。
  - 要求：由合并 Package publisher signer 创建并保存 dispatch withdraw `FunctionInfo`。
- [x] `MV2-204` 创建 `meme_events.move` 和稳定事件结构。
  - 依赖：`MV2-201`。
- [x] `MV2-205` 创建 Launch Registry 和确定性 Launch Object 地址规则。
  - 依赖：`MV2-202`。
- [x] `MV2-206` 添加 Package 初始化和地址确定性测试。
  - 依赖：`MV2-203`、`MV2-205`。

## Milestone 3：固定供应 Meme FA

- [x] `MV2-301` 实现 `meme_launchpad::create_meme`。
  - 依赖：`MV2-204`、`MV2-205`。
- [x] `MV2-302` 设置 FA `maximum_supply` 并一次性铸造全部供应。
  - 依赖：`MV2-301`。
- [x] `MV2-303` 确保 `MintRef` 不进入任何持久化资源。
  - 依赖：`MV2-302`。
- [x] `MV2-304` 私有保存 `TransferRef`，禁止 public getter。
  - 依赖：`MV2-301`。
- [x] `MV2-304A` 临时保存 `BurnRef`，只允许未交易取消，并在首笔买入时销毁。
  - 依赖：`MV2-301`。
- [x] `MV2-305` 注册 Dispatchable withdraw hook。
  - 依赖：`MV2-304`。
- [x] `MV2-306` 实现毕业前冻结、毕业后开放的状态检查。
  - 依赖：`MV2-305`。
- [x] `MV2-306A` 实现毕业迁移后销毁协议 `TransferRef`。
  - 依赖：`MV2-306`。
  - 要求：保留 Metadata 到 Launch 的只读关联，删除强制转账控制资源。
- [x] `MV2-307` 添加供应和转账权限测试。
  - 依赖：`MV2-304A`、`MV2-306A`。
  - 覆盖：创建者零余额、无增发入口、取消时全量烧毁、首笔买入后 BurnRef 销毁、普通转账失败、TransferRef 内部转账成功、毕业后普通转账成功、协议 TransferRef 已销毁。

## Milestone 4：曲线数学和交易

- [x] `MV2-401` 实现 `meme_curve_math` 的 checked `u128` 运算。
  - 依赖：`MV2-002`。
- [x] `MV2-402` 实现 buy quote 和 sell quote。
  - 依赖：`MV2-401`。
- [x] `MV2-403` 实现曲线手续费和协议/创建者分账。
  - 依赖：`MV2-402`。
- [x] `MV2-404` 实现 `buy_exact_in`。
  - 依赖：`MV2-307`、`MV2-403`。
- [x] `MV2-405` 实现 `sell_exact_in`。
  - 依赖：`MV2-404`。
- [x] `MV2-406` 实现 `min_amount_out` 和 `deadline_secs`。
  - 依赖：`MV2-404`、`MV2-405`。
- [x] `MV2-407` 实现 `CREATED -> CURVE_ACTIVE` 状态转换。
  - 依赖：`MV2-404`。
- [x] `MV2-408` 实现未交易 Launch 取消。
  - 依赖：`MV2-407`。
  - 要求：烧毁全部未售供应并销毁 BurnRef、TransferRef。
- [x] `MV2-409` 添加数学边界和交易测试。
  - 依赖：`MV2-406`。
  - 覆盖：零输入、零输出、溢出、舍入、极小储备、买卖单调性、往返交易、余额不足、滑点和过期。
- [x] `MV2-410` 添加随机买卖序列属性测试。
  - 依赖：`MV2-409`。
  - 覆盖：1,000 步数学状态随机序列，以及 250 步双账户真实 FA 买卖序列；
    每一步验证 APT/Meme 总量、实体/账面储备、费用和固定供应。

## Milestone 5：毕业和初始 CLOB 流动性

- [x] `MV2-501` 实现曲线边际价格到 CLOB fixed-point price 的转换。
  - 依赖：`MV2-401`、`MV2-002`。
- [x] `MV2-502` 实现 tick/lot 对齐和 4 bid + 4 ask 梯度。
  - 依赖：`MV2-501`。
- [x] `MV2-503` 实现 Controller signer 和 Launch signer 生成。
  - 依赖：`MV2-203`、`MV2-205`。
- [x] `MV2-504` 调用 CLOB Adapter 创建市场。
  - 依赖：`MV2-104`、`MV2-503`。
- [x] `MV2-505` 将真实 APT 和剩余 Meme 迁入 CLOB Vault。
  - 依赖：`MV2-504`。
- [x] `MV2-506` 通过现有 Router 创建初始 POST_ONLY 订单。
  - 依赖：`MV2-502`、`MV2-505`。
- [x] `MV2-507` 保存 `market_id`、订单标识和流动性锁定状态。
  - 依赖：`MV2-506`。
- [x] `MV2-508` 实现自动毕业和 permissionless `graduate`。
  - 依赖：`MV2-507`。
  - 实现：`buy_exact_in_and_graduate` 提供原子组合路径，独立
    permissionless `graduate` 提供可重试路径。
- [x] `MV2-509` 添加毕业原子性测试。
  - 依赖：`MV2-508`。
  - 覆盖：阈值不足、重复毕业、Adapter 未授权、市场创建失败、入金失败、挂单失败和完整成功路径。
  - 覆盖：完整成功、阈值不足、重复毕业、Adapter 未授权、Vault 资产错配和
    最后挂单失败。
- [x] `MV2-510` 添加毕业后 CLOB 端到端交易测试。
  - 依赖：`MV2-509`。
  - 覆盖：订单深度、IOC 买卖、清算、费用、取消、Vault 提款。

## Milestone 6：暂停、治理和费用领取

- [x] `MV2-601` 实现全局创建暂停。
- [x] `MV2-602` 实现 Launch 买入暂停且卖出保持开放。
- [x] `MV2-603` 实现多签应急暂停接口和事件。
- [x] `MV2-604` 实现毕业后创建者手续费领取。
- [x] `MV2-605` 实现协议手续费领取并与曲线储备隔离。
- [x] `MV2-606` 验证创建者、管理员和 keeper 均不能提取毕业做市库存。
- [x] `MV2-607` 添加权限矩阵和暂停恢复测试。
  - 覆盖：管理员买入暂停、暂停期间卖出、应急暂停双向阻断、恢复原状态、
    非管理员/非创建者失败、毕业前创建者费失败和两类费用实体余额守恒。

## Milestone 7：索引服务和 API

- [x] `MV2-701` 扩展 PostgreSQL schema。
  - 证据：新增 Launch、曲线成交、状态历史、毕业和费用领取表，以及状态/时间/
    trader/market 关联索引。
- [x] `MV2-702` 实现 Meme 事件投影和断点恢复。
  - 证据：Node 24 内置 SQLite 持久化 checkpoint、Launch、成交和事件幂等键；
    每页投影与断点在同一事务提交，进程重启后从下一 ledger version 续扫。
    `/health` 暴露处理器 checkpoint 和行数，`inspect:projections` 提供只读
    SQLite `quick_check`、双投影状态和文件/WAL 大小；`backup:projections`
    支持在线一致性备份及自动校验，`restore:projections` 要求服务停止确认并保留
    原数据库、WAL 和 SHM 回滚归档；已提交 checkpoint 覆盖的事件幂等键会自动
    清理，`compact:projections` 在备份后离线回收空闲页。
  - 当前阶段使用单进程 SQLite，避免引入 PostgreSQL；多副本和生产高可用时再
    迁移到 `offchain/schema.sql` 的 PostgreSQL 目标模型。
- [x] `MV2-703` 实现 Launch 列表和详情 API。
  - 证据：`GET /v1/memes` 和 `GET /v1/memes/{launch_id}` 使用稳定聚合 View
    返回链上当前状态。
- [x] `MV2-704` 实现链上 quote view 的 API 封装。
  - 证据：`GET /v1/memes/{launch_id}/quote` 原样封装 checked u64 买卖报价和费用拆分。
- [x] `MV2-705` 实现交易历史、毕业进度和状态 API。
  - 证据：新增 `trades`、`progress` API，进度全程使用 BigInt 计算。
- [x] `MV2-706` 更新 OpenAPI。
- [x] `MV2-707` 添加事件重复消费、乱序和重建测试。
- [x] `MV2-708` 验证毕业后 Meme Launch 与 CLOB `market_id` 的索引关联。
  - 证据：详情 API 返回 `marketId` 和 Graduation 信息；schema 对
    `clob_market_id` 添加唯一索引。

## Milestone 8：前端

- [x] `MV2-801` 新增 Meme Launch 列表和状态筛选。
- [x] `MV2-802` 新增创建表单和参数模板说明。
- [x] `MV2-803` 新增曲线买卖和链上报价。
- [x] `MV2-804` 新增滑点、deadline 和钱包余额校验。
  - 证据：0.5%/1%/3% 最小输出保护和 10 分钟链上 deadline；个人资产 API
    同时发现 CLOB 与毕业前 Meme FA，交易面板展示余额、支持 Max 并在签名前拦截余额不足。
- [x] `MV2-805` 新增毕业进度、真实/虚拟储备和风险提示。
- [x] `MV2-806` 新增交易确认后的局部缓存更新。
  - 证据：交易确认后仅刷新 Meme 列表、当前详情和当前成交查询。
- [x] `MV2-807` 毕业后自动切换到对应 CLOB 市场。
  - 证据：毕业详情显示 `Open CLOB`，直接选择关联 `marketId` 并切回交易终端。
- [x] `MV2-808` 添加组件、钱包 payload 和端到端测试。
  - 证据：Launch 页面覆盖报价、余额保护、创建 payload 和 CLOB 跳转；
    `local-web-wallet-e2e.js` 在 Localnet 运行创建、买入、卖出、原子毕业、
    Meme 资产查询和毕业市场发现。
- [x] `MV2-809` 统一 Meme Launch 与现有 Swap Market 的生命周期 UX。
  - 证据：Launchpad 使用 Curve → Graduation → CLOB 三阶段轨道；毕业中替换
    交易表单为过渡状态，毕业后替换为关联 Market 的 CLOB 交接面板，不再展示
    已失效的 Curve 下单控件。
- [x] `MV2-810` 在创建签名前展示链上治理模板。
  - 证据：`GET /v1/memes/templates/{template_id}` 封装 `meme_config` 两个 View，
    展示固定供应量、Curve 费用、毕业阈值、CLOB 费率和初始订单数；不存在或
    未启用的模板不能提交。
- [x] `MV2-811` 完成 Launchpad 发现和筛选体验。
  - 证据：增加阶段统计、名称/符号/ID 搜索、按最新或毕业进度排序，并将普通
    FA 创建入口命名为 `Token factory`，与 Meme 创建入口分离。
- [x] `MV2-812` 验证阶段化前端和模板 API。
  - 证据：Node 测试覆盖模板元组的精度安全映射；Vitest 覆盖模板参数、生命周期
    轨道、Curve 表单和毕业后 CLOB 跳转，方案见
    `docs/meme-v2-frontend-ux.md`。

## Milestone 9：部署、审计和灰度

- [x] `MV2-901` 增加 Localnet 部署和 Adapter 授权脚本。
  - 证据：`scripts/meme-v2-deploy.sh` 使用统一 publisher profile，对合并
    Package 执行一次发布，补跑一次性初始化、授权 Controller、写入显式模板，
    并在全部门禁通过前保持创建关闭。
- [x] `MV2-902` 增加 Devnet 网络 ABI 和地址检查。
  - 证据：`offchain/scripts/check-meme-v2-deployment.js` 校验 chain ID、统一
    Package 地址、必需 ABI、sidecar 初始化、Controller 授权、模板和创建开关；
    发布前仍强制执行既有 `0x5`/`0x7` ABI gate。
- [x] `MV2-903` 记录每类交易 Gas 基准。
  - 证据：Localnet Web Wallet E2E 对创建、曲线买卖、8 单自动毕业、
    permissionless 毕业和毕业后 CLOB IOC 生成结构化 Gas 报告；自动毕业
    少于 30% Gas 余量时测试失败。运行方式见 `docs/meme-v2-gas.md`。
- [ ] `MV2-904` 对曲线、TransferRef、Adapter 和毕业流程进行独立安全审计。
  - 审计准备已完成：完整合并 Move Package 的 SHA-256 manifest、敏感能力调用方
    白名单门禁、信任边界、安全属性和攻击矩阵见
    `docs/meme-v2-security-audit.md`。本项保持未完成，直至独立审计方签署冻结的
    source bundle hash。
- [ ] `MV2-905` 修复所有 P0/P1 和已确认 P2 问题。
  - 自动化准备已完成：独立 JSON 登记表逐条记录问题级别、状态、修复 commit、
    复测证据 SHA-256 和复测人员；P0/P1/已确认 P2 未关闭时 fail-closed。
    独立审计 attestation 必须绑定登记表原始字节 SHA-256，最终发布门禁重算
    三类未结数量并拒绝发布记录中的手工零值绕过。本项保持未完成，直至真实
    审计发现全部按规则关闭并由审计方复测。
- [ ] `MV2-906` 使用受限参数模板进行 Devnet canary。
  - 自动化准备已完成：`devnet-canary-v1` 限制真实 APT 暴露、手续费和初始
    挂单数；部署记录绑定配置 SHA-256，并通过 View 逐字段核对链上模板。只读
    证据构建器会从 Devnet 重新验证 16 笔交易的 sender、入口、事件、时间窗和
    Gas，并确认 creation 关闭、Adapter 已恢复。操作步骤见
    `docs/meme-v2-devnet-canary.md`。本项保持未完成，直至 Devnet 演练和证据
    评审完成。
- [ ] `MV2-907` 验证索引重建、暂停、撤销 Adapter 和故障恢复。
  - 自动化准备已完成：链上脚本按 creation → Adapter → Launch → Market
    顺序执行 containment，恢复时保持 creation 最后开启；独立 Docker 脚本
    重启 backend 并对账链上数量与两个投影的 ledger lag。Localnet 已验证
    Launch `1 → 6 → 1` 精确恢复、撤权毕业原子回滚，以及恢复授权后的
    permissionless graduation。见 `docs/meme-v2-recovery.md`。本项保持未完成，
    直至 Devnet 演练和证据评审完成。
- [ ] `MV2-908` 完成最终验收并签署发布记录。
  - 离线 fail-closed 门禁已完成：统一校验 clean audit manifest、独立审计签署、
    Devnet canary/recovery/Gas 证据、源码与配置 hash、Package/Controller 地址、
    未结问题和三方审批，并生成确定性 acceptance digest。模板和流程见
    `docs/meme-v2-release.md`。本项保持未完成，直至 `MV2-904` 至 `MV2-907`
    全部完成、门禁通过且摘要按项目治理规则签署。
- [x] `MV2-909` 增加统一的离线发布就绪状态检查。
  - 证据：`npm run check:meme-v2-readiness` 验证经济模型、威胁模型、受限
    canary 配置、Devnet 目标快照、Localnet Gas/恢复演练和干净审计 manifest；
    独立审计、真实 Devnet canary/Gas/恢复证据与最终发布记录单独计数并保持
    fail-closed。`--allow-blocked` 仅用于非阻塞状态面板，不改变报告结果；
    最终发布仍必须通过 `check:meme-v2-release`。
- [x] `MV2-910` 增加非破坏性的发布证据工作目录准备器。
  - 证据：`npm run prepare:meme-v2-release` 仅复制白名单 JSON，以 `0600`
    创建新文件、拒绝私钥/助记词/API Key 等敏感字段、优先选择已生成的 Devnet
    证据且绝不覆盖已有审核材料；`.release/` 已加入忽略规则。Canary 证据模板
    同时修正为结束时 Adapter 必须恢复授权，与链上证据构建器和最终门禁一致。
- [x] `MV2-911` 增加独立审计发现登记与修复闭环门禁。
  - 证据：`npm run check:meme-v2-audit-findings` 校验稳定 finding ID、P0-P3、
    open/fixed/rejected/duplicate 状态及修复复测材料；最终 release acceptance
    将登记表作为第八份证据，由审计 attestation 绑定其 SHA-256，并从逐条记录
    重算 `openP0`、`openP1` 和 `openAcceptedP2`。
- [x] `MV2-912` 增加可复核的外部审计冻结源码交接目录。
  - 证据：`npm run prepare:meme-v2-audit-handoff` 直接从 clean manifest
    指定的 Git commit 导出 17 个 Move scope 文件，逐文件和整体 bundle
    校验后以只读模式写入 `.audit/handoff/`；同时携带 threat model、审计指南和
    响应模板。`npm run check:meme-v2-audit-handoff` 校验确定性 handoff
    manifest、全部文件哈希并拒绝额外文件、缺失文件、符号链接和路径穿越。
- [x] `MV2-913` 将冻结审计 handoff 纳入统一本地 readiness。
  - 证据：readiness 自动发现与 clean audit manifest 的源码 bundle 和 manifest
    SHA-256 同时匹配的 handoff；校验器交叉绑定内嵌 manifest、threat model、
    Git commit 和顶层身份，任何篡改或陈旧快照都会阻塞本地准备。该门禁仅使
    Local preparation 达到 `8/8`，不会替代 `MV2-904` 的独立审计签字。
- [x] `MV2-914` 强制 Devnet canary 交易前外部审计准入。
  - 证据：`npm run check:meme-v2-canary-admission` 离线绑定当前 Move scope、
    clean manifest、独立 attestation、findings、冻结 handoff 和受限参数模板；
    `meme-v2-deploy.sh --network devnet --canary` 在编译、读取 signer profile、
    RPC 请求和交易提交前强制执行。仅 offchain/前端/文档 commit 前进且 Move
    scope 与受审 commit 一致时允许继续；缺少签字、P0/P1/P2 未关闭或合约范围
    漂移时 fail-closed。
- [x] `MV2-915` 增加不可覆盖的 Devnet canary 运行记录准备器。
  - 证据：`npm run prepare:meme-v2-canary-run` 仅接受公开 actor 地址，在
    creation 关闭时重跑外部审计准入，并以 `0600` 新建 schema-v2 运行记录；
    记录绑定审计 commit、源码、manifest、attestation、findings、canary 配置、
    部署 ledger、Package/Controller 和 actor 集合。Devnet 证据构建器在首次
    RPC 前验证可复核绑定，最终 release gate 再与八份证据的真实字节 SHA-256
    交叉核对；本项不替代 `MV2-906` 的真实 Devnet 演练。
- [x] `MV2-916` 统一 Localnet、Devnet 与 Docker Compose 发布入口。
  - 证据：`localnet-release.sh` 一键启动并验证节点、合并 Package、测试市场、
    Meme 模板、API/前端和 Bot；`devnet-release.sh` 按审计准入 → ABI →
    profile → 合并发布 → Meme 初始化 → creation 关闭验证顺序执行，并可选择
    host 或 Docker runtime。底层 `devnet-deploy.sh` 同样强制审计准入；旧
    Devnet 发布包装器已删除，只保留统一入口。`compose.devnet.yaml` 默认
    发布 `0.0.0.0:3300`，仅挂载公开 deployment 和只读 secret，增加
    init、no-new-privileges、日志轮转及 Meme 安全状态验证。

## 完成定义

Meme Launch V2 只有同时满足以下条件才算完成：

- 所有 TODO 的实现和测试合并。
- CLOB 原有测试无回归。
- Meme Move 单元、属性和端到端测试全部通过。
- 安全审计发布阻塞项归零。
- 升级策略、链 ID、CLOB 地址、Meme 地址和 Controller 地址均有可验证记录。
- 成功完成至少一次从创建、曲线买卖、毕业到 CLOB 买卖/提款的完整链上演练。
