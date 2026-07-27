# Meme Launch V2 Gas 基准

Gas 基准由完整 Localnet Web Wallet E2E 生成，覆盖：

- 创建 Meme；
- 曲线普通买入和普通卖出；
- 带 8 个初始订单的原子自动毕业；
- 独立、permissionless 毕业；
- 毕业后 CLOB IOC 交易。

## 生成报告

先启动 Localnet：

```bash
./scripts/local-dev.sh
```

在另一个终端运行：

```bash
cd offchain
npm run test:local:web-wallet
```

报告默认写入 `.localnet/meme-v2-gas-report.json`。可以通过
`LOCAL_E2E_GAS_REPORT=/absolute/path/report.json` 指定输出位置。

每条记录包含入口函数、交易哈希、实际 `gas_used`、Web Wallet 配置的
`maxGasAmount` 和剩余空间 `headroomBps`。测试会拒绝缺少任一场景、实际
Gas 超过配置上限或自动毕业剩余空间低于 30% 的报告。

Localnet 数据用于回归和发现异常，不替代 Devnet canary 的最终发布证据。
Devnet 发布记录必须使用同一 schema 重新测量，并保存链 ID、Package 地址、
代码版本和交易哈希。

Devnet canary 完成后，使用只读证据构建器从已提交交易生成 Gas 报告：

```bash
cd offchain
npm run build:meme-v2-devnet-evidence -- \
  --deployment ../.devnet/meme-v2-deployment.json \
  --audit-manifest ../.audit/meme-v2-security-manifest.json \
  --canary-config ../config/meme-v2.devnet-canary.json \
  --run ../.devnet/meme-v2-devnet-run.json
```

该命令直接使用 Devnet 返回的 `gas_used` 和 `max_gas_amount`，不会重新提交
交易，也不会读取交易私钥。

## 当前 Localnet 基准

2026-07-26 在 Chain ID `164`、模板 `0`、8 个初始订单下测得：

| 场景 | Gas used | 上限 | 余量 |
|---|---:|---:|---:|
| 创建 Meme | 30,052 | 200,000 | 84.97% |
| 曲线买入 | 16,240 | 200,000 | 91.88% |
| 曲线卖出 | 242 | 200,000 | 99.87% |
| 自动毕业 | 101,097 | 200,000 | 49.45% |
| Permissionless 毕业 | 95,685 | 200,000 | 52.15% |
| 毕业后 CLOB IOC | 9,115 | 200,000 | 95.44% |

完整函数、交易哈希与原始整数记录保存在
`docs/evidence/meme-v2-gas-localnet.json`。Localnet 重启后交易哈希不可用于
公共浏览器查询，因此该文件只作为本仓库版本的回归证据。
