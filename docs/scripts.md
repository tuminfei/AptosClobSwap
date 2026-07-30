# Scripts 使用说明

本文统一说明 `aptos-move/aptos-clob-swap/scripts/` 下的运维脚本，并按
Localnet 和 Devnet 两类整理。

所有示例默认从项目目录执行：

```bash
cd aptos-move/aptos-clob-swap
```

## 使用约定

- Localnet 使用 `.localnet/` 保存测试账户、部署记录、日志和 SQLite 投影。
- Devnet 默认使用 `.devnet/` 保存 Profile 环境、部署记录和操作证据。
- `--dry-run`、`--check-only`、`--preflight-only` 或不带 `--apply` 通常表示
  只读检查，但应以各脚本的 `--help` 为准。
- 带 `--apply`、`--submit`、发布、Faucet、创建市场或恢复操作的命令会改变
  链上状态。
- `profile.env` 只保存公开路径、地址和端点；私钥保存在对应
  `.aptos/config.yaml` 中，不能提交到 Git。
- Devnet 会重置。执行写操作前，脚本会核对当前 Chain ID 与
  `deployment.json`，不匹配时必须重新部署，不能绕过检查。

## Localnet

### 推荐流程

一条命令发布合约、启动 API/UI 和测试 Bot，并在后台保持运行：

```bash
./scripts/localnet-release.sh
```

停止由脚本启动的 Localnet、应用和 Bot：

```bash
./scripts/local-dev-stop.sh
```

需要前台运行并在终端查看生命周期时：

```bash
./scripts/local-dev.sh
```

`local-dev.sh` 会停止原有的脚本托管环境、启动新的 Localnet、重新发布合约，
并删除旧账本对应的本地投影数据库。Localnet 的测试密钥不能用于 Devnet、
Testnet 或 Mainnet。

只部署合约，不启动 API/UI 和 Bot：

```bash
./scripts/localnet-release.sh --contracts-only
```

### Localnet 脚本清单

| 脚本 | 用途 | 默认影响 |
| --- | --- | --- |
| `localnet-release.sh` | 一键启动、发布、初始化、验证，并可启动应用和 Bot | 写 Localnet；后台运行 |
| `local-dev.sh` | 完整前台开发环境；可用 `APTOS_LOCAL_DETACH=1` 转后台 | 重建脚本托管环境并写 Localnet |
| `local-dev-stop.sh` | 停止脚本托管的 Localnet、应用和 Bot | 停止本地进程 |
| `localnet-start.sh` | 只启动 Aptos Localnet、REST 和 Faucet | 启动或重置本地节点 |
| `localnet-deploy.sh` | 编译、测试、发布合约，初始化市场和 Meme V2 | 写 Localnet |
| `create-test-market.sh` | 创建测试 FA 和 `TOKEN/APT` 市场 | 默认写链；`--dry-run` 只预览 |
| `test-local-pages.sh` | 前端页面测试、类型检查和生产构建 | 不写链；可能安装 npm 依赖 |
| `test-local-web-wallet.sh` | Web Wallet 真实 Localnet 交易和页面测试 | 会启动环境并写 Localnet |
| `test-local-meme-recovery.sh` | 演练 Meme containment、恢复和毕业回滚 | 写 Localnet并生成证据 |
| `multisig-localnet-rehearsal.sh` | 演练原生 3/5 多签发布、管理和 Treasury 操作 | 写 Localnet；使用测试密钥 |

### 分步启动

需要单独控制节点与部署时：

```bash
./scripts/localnet-start.sh
./scripts/localnet-deploy.sh
```

默认端点：

| 服务 | 地址 |
| --- | --- |
| Aptos REST | `http://127.0.0.1:8080/v1` |
| Faucet | `http://127.0.0.1:8081` |
| 应用 | `http://127.0.0.1:3000` |

### 创建测试市场

先预览参数和交易：

```bash
./scripts/create-test-market.sh \
  --dry-run \
  --no-prompt \
  --name "USD Test" \
  --symbol USDT \
  --decimals 6 \
  --supply 5000000 \
  --price-step 0.0001 \
  --size-step 0.01
```

确认后去掉 `--dry-run`。批量创建三个市场：

```bash
./scripts/create-test-market.sh \
  --no-prompt \
  --name "Batch Token" \
  --symbol BATCH \
  --count 3
```

该脚本虽然可以通过参数指向其他部署，但定位是测试市场工具，不建议直接用于
Devnet 正式资产。

### Localnet 测试

只运行页面、类型和构建检查：

```bash
./scripts/test-local-pages.sh
```

运行真实 Web Wallet Localnet 操作和页面测试：

```bash
./scripts/test-local-web-wallet.sh
```

常用环境变量：

```bash
# 强制使用新 Localnet
LOCAL_E2E_FRESH=1 ./scripts/test-local-web-wallet.sh

# 测试结束后保留环境
LOCAL_E2E_KEEP_RUNNING=1 ./scripts/test-local-web-wallet.sh

# 跳过真实链上操作，仅执行页面部分
LOCAL_E2E_SKIP_CHAIN=1 ./scripts/test-local-web-wallet.sh
```

`test-local-pages.sh` 和 `test-local-web-wallet.sh` 没有 `--help` 参数，直接运行
即开始测试。

### Localnet 恢复与多签演练

完整 Meme 恢复演练：

```bash
./scripts/test-local-meme-recovery.sh
```

原生 3/5 多签演练：

```bash
./scripts/multisig-localnet-rehearsal.sh
```

复用已经运行的 Localnet：

```bash
./scripts/multisig-localnet-rehearsal.sh --no-start
```

演练生成的 Owner 密钥是确定性测试密钥，只能用于 Localnet。

## Devnet

### 推荐发布流程

Devnet 发布分为审计准入、发布、经济模板配置、开放创建和运行服务五个阶段。

#### 1. 审计和只读预检

准备审计交付目录：

```bash
./scripts/devnet-audit.sh prepare
```

拿到独立审计报告、最终 findings 和 attestation 后验证：

```bash
./scripts/devnet-audit.sh verify \
  --report /secure/reviews/meme-v2-final-audit.pdf
```

只运行发布准入和网络 ABI 检查：

```bash
./scripts/devnet-release.sh --preflight-only
```

#### 2. 发布并初始化

推荐使用统一入口：

```bash
./scripts/devnet-release.sh
```

发布完成后，全局 Meme 创建仍保持关闭。需要同时启动服务时：

```bash
# Host 模式
./scripts/devnet-release.sh --start-host

# Docker 模式
./scripts/devnet-release.sh \
  --start-docker \
  --port 3300 \
  --bind 0.0.0.0
```

`--skip-audit` 只适合明确接受风险的 Devnet 测试，不会跳过 ABI、Move 测试、
初始化或部署后验证。

#### 3. 创建 Economic Template

默认只读预览：

```bash
./scripts/devnet-create-economic-template.sh
```

确认输出后创建 Template ID `1`：

```bash
./scripts/devnet-create-economic-template.sh \
  --apply \
  --confirm create-economic-template:1
```

该命令只提交以下模板交易：

1. 以 `enabled = false` 写入 Launch Template。
2. 写入 Graduation Template。
3. 以 `enabled = true` 更新 Launch Template。

它不会调用 `set_creation_enabled(true)`，并要求模板变更期间全局创建保持关闭。

#### 4. 开启全局 Meme 创建

先进行只读准入检查：

```bash
./scripts/devnet-enable-meme-creation.sh
```

脚本检查：

- Chain ID、模块地址和 Meme V2 ABI；
- Economic Template 已启用；
- Graduation Template 已配置；
- Registry 和 Adapter 已初始化；
- Controller 已获得 Adapter 授权；
- 单签管理员 Profile 与合约管理员一致且有 Gas。

确认后开启：

```bash
./scripts/devnet-enable-meme-creation.sh \
  --apply \
  --confirm enable-meme-creation:1
```

成功后会生成 `.devnet/meme-creation-enabled.json`。如果部署文件和 Profile
位于服务器的其他目录：

```bash
./scripts/devnet-enable-meme-creation.sh \
  --deployment /srv/aptos/deployment.json \
  --env-file /srv/aptos/profile.env
```

该脚本只支持管理员私钥直接控制的单签部署。多签部署应使用本文后面的多签流程。

#### 5. 启动和验证服务

使用已有部署启动 Host 服务：

```bash
./scripts/devnet-start.sh \
  --deployment .devnet/deployment.json \
  --port 3000
```

使用 Docker：

```bash
./scripts/devnet-docker-start.sh \
  --deployment .devnet/deployment.json \
  --port 3300
```

验证 Docker 应用与链上部署是否一致：

```bash
./scripts/devnet-docker-verify.sh \
  --deployment .devnet/deployment.json \
  --base-url http://127.0.0.1:3300
```

`releaseMode = devnet-canary` 的部署按受限 canary 策略要求最终创建开关关闭，
因此应在测试窗口关闭后运行最终 `devnet-docker-verify.sh`。短暂开放窗口的
操作和证据流程见 `docs/meme-v2-devnet-canary.md`。

停止 Docker 服务：

```bash
./scripts/devnet-docker-stop.sh
```

`--volumes` 会同时删除 Bot 和 CLOB/Meme 投影数据卷：

```bash
./scripts/devnet-docker-stop.sh --volumes
```

### Devnet 脚本清单

| 脚本 | 用途 | 默认影响 |
| --- | --- | --- |
| `devnet-audit.sh` | 准备或验证独立审计准入材料 | 不读私钥、不写链 |
| `devnet-init.sh` | 创建/复用发布 Profile，并确保有 Gas | 创建本地 Profile；默认请求 Faucet |
| `devnet-deploy.sh` | 底层编译、测试和发布入口 | 默认写 Devnet；`--check-only` 只读 |
| `devnet-release.sh` | 推荐的一键发布、初始化、验证和可选启动入口 | 默认写 Devnet；创建入口保持关闭 |
| `devnet-create-economic-template.sh` | 模拟、预览、创建或替换 Economic Template | 默认只读；`--apply` 写三笔模板交易 |
| `devnet-enable-meme-creation.sh` | 验证准入条件并开启全局创建 | 默认只读；`--apply` 写一笔管理交易 |
| `devnet-start.sh` | 使用已有部署启动 Host API/UI | 不写链；启动本地服务 |
| `devnet-docker-start.sh` | 启动 Docker frontend/backend 和可选 Bot | 不发布合约；启动容器 |
| `devnet-docker-verify.sh` | 核对应用、Chain ID、模块和运行状态 | 只读 |
| `devnet-docker-stop.sh` | 停止 Docker 服务 | 停止容器；`--volumes` 删除投影卷 |
| `meme-v2-rebuild-index.sh` | 验证或重启 Backend 并对账投影 | 不写链；重启需确认 |
| `meme-v2-recovery.sh` | 查看、contain 或恢复 Meme V2 | `status` 只读；写操作需 `--apply` |

### 底层 Devnet Profile 与发布

一般优先使用 `devnet-release.sh`。需要分步操作时：

```bash
./scripts/devnet-init.sh
source .devnet/profile.env
./scripts/devnet-deploy.sh --check-only
./scripts/devnet-deploy.sh
```

复用已有 Profile 且不请求 Faucet：

```bash
./scripts/devnet-init.sh \
  --profile <profile-name> \
  --profile-dir /secure/aptos-profile \
  --no-fund
```

`devnet-deploy.sh` 是底层发布工具，不负责启动应用。正式流程应优先使用
`devnet-release.sh`，以保留完整准入和验证顺序。

### Devnet 投影检查和重建

只读检查 Backend 投影与链上状态：

```bash
./scripts/meme-v2-rebuild-index.sh
```

重启 Backend 并重新对账：

```bash
./scripts/meme-v2-rebuild-index.sh \
  --restart-backend \
  --confirm restart-backend
```

该脚本不读取发布私钥，也不提交 Aptos 交易。

### Devnet 故障隔离与恢复

读取当前状态：

```bash
./scripts/meme-v2-recovery.sh \
  --deployment .devnet/deployment.json \
  --action status
```

预览 containment：

```bash
./scripts/meme-v2-recovery.sh \
  --deployment .devnet/deployment.json \
  --action contain \
  --launch-id 0 \
  --market-id 1
```

脚本会打印精确确认值。复核后增加：

```bash
--apply --confirm "contain:<module-address>"
```

恢复时顺序相反，并且默认不会重新开启全局创建：

```bash
./scripts/meme-v2-recovery.sh \
  --deployment .devnet/deployment.json \
  --action recover \
  --launch-id 0 \
  --market-id 1
```

只有明确增加 `--enable-creation`，恢复流程才会在最后重新开放创建。完整流程见
`docs/meme-v2-recovery.md`。

### Devnet 多签流程

多签部署不能使用 `devnet-enable-meme-creation.sh`，因为合约管理员是多签地址，
单个 Owner Profile 不等于管理员 signer。

生成开启创建的确定性 Payload 和 Manifest：

```bash
./scripts/multisig-build-payload.sh set-creation \
  --network devnet \
  --multisig-address "$MULTISIG" \
  --enabled true \
  --output .multisig/set-creation-true.json
```

Owner 1 先预览，再增加 `--submit` 创建提案：

```bash
./scripts/multisig-proposal.sh propose \
  --manifest .multisig/set-creation-true.manifest.json \
  --profile owner-1 \
  --profile-dir /secure/owner-1
```

其他 Owner 分别执行 `verify`/`approve`，达到门槛后执行 `execute`。脚本默认只
打印 Aptos CLI 命令，只有 `--submit` 才提交 Owner 操作。完整流程见
`docs/multisig.md`。

## 同时支持 Localnet 和 Devnet 的底层脚本

以下脚本已在前面的对应环境流程中出现，不建议脱离发布手册单独组合：

| 脚本 | Localnet | Devnet |
| --- | --- | --- |
| `meme-v2-deploy.sh` | `--network local` 发布或初始化 Meme V2 | `--network devnet`，支持 canary、审计准入和 `--check-only` |
| `meme-v2-recovery.sh` | 可对 Localnet deployment 执行状态、隔离和恢复 | 同样支持 Devnet，写操作需要确认 |
| `multisig-build-payload.sh` | 可生成 Localnet 演练 Payload | 生成绑定 Chain ID 的 Devnet 治理 Payload |
| `multisig-proposal.sh` | 操作 Localnet 多签提案 | 由隔离的 Devnet Owner Profile 分别操作 |

查看底层参数：

```bash
./scripts/meme-v2-deploy.sh --help
./scripts/meme-v2-recovery.sh --help
./scripts/multisig-build-payload.sh --help
./scripts/multisig-proposal.sh --help
```

## 不应直接执行的内部 Helper

以下文件由其他脚本 `source`，不是独立操作入口：

- `local-common.sh`
- `devnet-network.sh`
- `devnet-docker-common.sh`

## 操作前检查清单

### Localnet

- 确认没有需要保留的 `.localnet/` 账本或投影数据。
- 确认端口 `3000`、`8070`、`8080` 和 `8081` 未被其他服务占用。
- 确认没有把 Localnet 测试私钥复制到公共网络配置。

### Devnet

- 确认 `deployment.json`、REST URL、Chain ID 和页面模块地址一致。
- 确认使用的是部署该 Package 的管理员 Profile 或正确的多签流程。
- 先运行只读预览，再复制脚本打印的精确确认值。
- Economic Template 变更期间保持 `creation_enabled = false`。
- 开启创建前确认 Graduation Template 和 Controller Adapter 均已就绪。
- 保存交易哈希和脚本生成的 evidence，不保存私钥或 API Key。
