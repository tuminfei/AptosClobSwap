# Meme V2 Threat Model

状态：**内部威胁建模完成，等待独立审计**。

本模型覆盖合并后的整个 `AptosClobSwap` Move Package，而不只覆盖
`sources/aptos_meme_launch_v2/`。原因是 Controller signer、Launch signer
和 Adapter 都通过同一 Package 内的 `public(package)` 边界协作。

结构化模型位于
`docs/evidence/meme-v2-threat-model-v1.json`，可通过以下命令验证：

```bash
cd offchain
npm run check:meme-v2-threat-model
```

验证器要求所有必需的资产、参与者、信任边界、威胁域和安全性质均有唯一 ID
和完整引用。固有风险为 High/Critical 的威胁必须至少具有链上控制和自动测试；
残余 High/Critical 风险会直接导致门禁失败。

## 数据流和信任边界

```mermaid
flowchart LR
  Trader["Trader / Creator / Keeper"] -->|"TB-ENTRY: signed entries"| Launchpad["meme_launchpad"]
  Admin["Package / CLOB Admin"] -->|"TB-GOVERNANCE"| Config["meme_config"]
  Admin -->|"grant or revoke"| Adapter["meme_market_adapter"]
  Config -->|"Controller signer"| Launchpad
  Launchpad -->|"TB-FA-CAPABILITY"| FA["Aptos Fungible Asset"]
  Launchpad -->|"Launch signer"| Registry["meme_registry"]
  Launchpad -->|"TB-ADAPTER"| Adapter
  Adapter --> RegistryMarket["swap_market_registry"]
  Adapter --> Router["swap_router"]
  Router --> Vault["swap_vault"]
  Launchpad -->|"TB-ASSET-CUSTODY"| CurveStore["Curve APT / Meme stores"]
  Launchpad --> FeeStore["Controller fee store"]
  Launchpad --> Events["Canonical events and views"]
  Events -->|"TB-INDEXER"| Indexer["Indexer / API projection"]
  Indexer --> UI["Frontend"]
  Upgrade["Compatible package upgrade"] -->|"TB-PACKAGE-UPGRADE"| Config
  Upgrade --> Launchpad
  Upgrade --> Adapter
```

链上资源、事件和 View 是最终权威。Indexer 和前端不能授权交易，也不能覆盖
链上状态。

## 重点资产

| 资产 | 主要风险 | 核心控制 |
| --- | --- | --- |
| 固定供应和 MintRef | 增发 | MintRef 不持久化；完整 Package caller gate |
| TransferRef | 毕业前绕过冻结 | 私有资源保存；毕业/取消时销毁 |
| BurnRef | 交易后销毁用户资产 | 首笔买入销毁；取消仅允许未交易 Launch |
| Controller / Launch signer | 同 Package 权限扩散 | ExtendRef 私有；调用方清单和源码哈希 |
| 曲线真实 APT 储备 | 虚拟储备支付、舍入抽取 | checked u128；卖出受真实储备上限约束 |
| Creator / Protocol fee | 与储备混用 | Controller 独立存储和账面余额 |
| CLOB 毕业库存 | 部分迁移或错误梯度 | 单交易原子毕业；价格和数量由合约计算 |
| 生命周期 | 重复毕业、错误恢复 | 显式状态机、阈值和 pause reason |
| Indexer 投影 | 重复、乱序、重启和卷损坏 | 幂等事件键、SQLite 事务 checkpoint、重建对账 |

## 威胁域

结构化模型覆盖 13 个必需域：

1. MintRef 生命周期。
2. TransferRef 泄露。
3. BurnRef 销毁时机。
4. Controller 和 Launch signer 调用边界。
5. Adapter 授权、撤销和错误资产。
6. 曲线舍入、dust 和往返交易。
7. 真实/虚拟储备、手续费和 CLOB 抵押物隔离。
8. 毕业原子性、重复执行和失败回滚。
9. 管理员模板、暂停、授权和费用领取。
10. Permissionless keeper 的调用时机和输入控制。
11. Compatible upgrade 的权限扩展。
12. Slippage、deadline 和交易排序。
13. Indexer 重复消费、乱序和重启恢复。

每个威胁都记录攻击者、资产、边界、安全性质、固有风险、控制证据、残余风险
和责任人。机器可读模型是权威清单；本文用于审阅导航。

## 风险结论

当前 13 个威胁均有链上和测试控制，最高残余风险为 **Medium**。以下风险不能
仅靠当前代码消除：

- 管理员仍为单 signer。Devnet 可通过受限参数、创建关闭和 Adapter 撤权降低
  暴露；生产部署必须迁移到 Aptos multisig 和治理审批。
- Compatible upgrade 的合法持有人仍可发布恶意但 ABI 兼容的代码。发布门禁
  只能确保源码、审计和证据哈希一致，不能替代可信治理。
- CLOB 和 Meme Indexer 当前使用单进程 SQLite 持久化，普通服务重启可以续扫；
  卷丢失或损坏仍需要链上重放和对账，多副本生产部署仍需迁移到高可用索引服务。
- 用户仍可能主动选择过宽滑点。合约保证 `min_amount_out` 和 deadline，但不能
  替用户选择风险参数。

## 审计和发布绑定

`npm run audit:meme-v2` 会先验证威胁模型，并把模型 SHA-256 写入
`.audit/meme-v2-security-manifest.json`。最终发布门禁同时要求：

1. audit manifest 中模型状态为 `pass`；
2. 模型 ID 为 `meme-v2-threat-model-v1`；
3. 模型 SHA-256 合法；
4. 独立审计 attestation 签署相同的模型 SHA-256。

因此修改威胁模型、源码或外部审计签名中的任意一个，都需要重新审阅和签署。
