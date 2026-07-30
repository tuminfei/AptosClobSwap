# Aptos CLOB Swap

Aptos CLOB Swap is an open AI-assisted Move project for building a swap product on top of the `0x5::aptos_trading` framework.

The product goal is simple: provide a familiar one-click swap experience while using Aptos' central limit order book primitives for price discovery, matching, and liquidity. Users interact with a swap router; makers and liquidity operators interact with limit-order and bounded batch-order entry points.

## Project Shape

The current implementation is a dynamic multi-market CLOB swap that supports:

- Market-style exact-in swaps using IOC orders.
- Atomic exact-out buys with full-fill and maximum-input guarantees.
- Maker limit orders using GTC or POST_ONLY, with personal open-order display and cancellation.
- Dynamic Trading Vault assets, deposits, available-balance withdrawals to the active signer, and available/reserved/total balance display.
- Precision-aware Fungible Asset publication. The web UI uses retryable two-step `TOKEN/APT` creation; the CLI also supports atomic creation.
- Dynamic market discovery and search, order-book depth, recent trades, and KLineChart OHLCV candles.
- A clearinghouse layer for balance checks, settlement, fee accounting, and cleanup callbacks.
- Events and indexer-friendly state for quotes, fills, order status, and swap history.
- A logically isolated `aptos_meme_launch_v2::*` module group for fixed-supply
  Meme launches, bonding-curve trading, and atomic graduation into the CLOB.

The CLOB and Meme modules are one `AptosClobSwap` Move package with one
`Move.toml` and one published address. Meme sources live under
`sources/aptos_meme_launch_v2/`; their separate module namespace keeps the
domain boundary visible without creating a second Move project.

## Why CLOB Swap

Traditional AMM swaps price trades against a liquidity curve. This project instead maps swap intent to order-book execution:

- A user swap becomes a taker order.
- A liquidity provider quote becomes a maker order.
- Slippage protection becomes a limit price or minimum output check.
- Partial fills are handled through IOC semantics.

This makes the UI feel like a swap while the execution model remains a full on-chain order book.

## Meme Launch V2

Meme Launch V2 adds a governed token-launch lifecycle to the same product. A
creator launches a fixed-supply Fungible Asset from an approved economic
template, users trade it against APT on a bonding curve, and a successful
launch graduates atomically into a normal Aptos CLOB Swap market.

The launch and trading experience includes:

- Governed templates for supply, virtual liquidity, graduation threshold,
  curve fees, creator fees, CLOB precision, and initial liquidity allocation.
- One-time fixed-supply minting with no persisted `MintRef`.
- Exact-in curve buys and sells with checked integer math, slippage protection,
  transaction deadlines, and isolated protocol/creator fee accounting.
- Token transfers locked during curve trading and opened only after successful
  CLOB graduation.
- Permissionless graduation after the APT threshold is reached.
- Atomic creation of the Meme/APT CLOB market, migration of remaining Meme and
  APT liquidity into the Trading Vault, and placement of an aligned initial
  four-bid/four-ask order ladder.
- A unified frontend journey from Meme discovery and curve trading to the
  graduated CLOB market, including lifecycle status, progress, reserves,
  recent trades, quotes, and wallet balances.
- An optional test Bot that creates disposable Meme tokens, performs seeded
  random curve buys and sells, graduates successful launches, and rotates to a
  newly created token.

```mermaid
flowchart LR
  Template["Governance-approved template"] --> Create["Create fixed-supply Meme FA"]
  Create --> Curve["CURVE_ACTIVE<br/>APT bonding-curve buy / sell"]
  Curve --> Threshold{"Graduation APT<br/>threshold reached?"}
  Threshold -->|No| Curve
  Threshold -->|Yes| Paused["BUY_PAUSED<br/>sells remain available"]
  Paused --> Graduate["Permissionless atomic graduation"]
  Graduate --> Market["CLOB_ACTIVE<br/>Meme / APT market"]
  Market --> Trade["Swap, maker orders,<br/>cancel and Vault withdrawal"]
  Create -. no trades .-> Cancelled["CANCELLED<br/>supply and capabilities destroyed"]
  Curve -. emergency action .-> Emergency["EMERGENCY_PAUSED"]
  Emergency -. reviewed recovery .-> Restore["Restore saved pre-pause state"]
  Restore --> Curve
  Restore --> Paused
```

The global creation switch is disabled by default. Administrative launch
templates, emergency controls, Adapter authorization, and fee claims require
the configured governance signer. Production activation remains blocked until
the independent security audit, restricted Devnet canary, recovery exercise,
and final release approvals are complete.

## System Architecture

The user transaction path and the market-data path are deliberately separated. User-signed writes go directly to Aptos through either an extension wallet or the isolated browser Web Wallet, while the off-chain service builds a read-only projection for quotes, depth, recent trades, and candles.

```mermaid
flowchart LR
  subgraph Client["Client layer"]
    User["Trader / Maker / Token Creator"]
    UI["React Web UI<br/>Swap / Maker / Vault / Token Launch / KLine"]
    Wallet["Extension Wallet<br/>Aptos Wallet Adapter"]
    WebWallet["Web Wallet<br/>official Aptos TS SDK"]
  end

  subgraph Offchain["Off-chain read layer"]
    API["Node.js HTTP API"]
    Projection["ChainProjection<br/>market discovery + event projection"]
    Quote["BigInt quote engine<br/>depth / quote / OHLCV"]
    Bot["CLOB liquidity + Meme launch/test bots"]
  end

  subgraph Chain["Aptos on-chain execution"]
    REST["Aptos REST API / VM"]
    Factory["token_factory<br/>FA publication + mint authority"]
    Registry["swap_market_registry<br/>pair + precision config"]
    Router["swap_router<br/>swap / maker / cancel"]
    Book["0x7 Market + Order Book"]
    Clearing["swap_clearinghouse<br/>validation + settlement"]
    Vault["swap_vault<br/>available + reserved balances"]
    Events["swap_events<br/>stable indexer contract"]
    MemeConfig["meme_config<br/>governed templates + Controller"]
    Launchpad["meme_launchpad<br/>create + curve + graduation"]
    MemeAdapter["meme_market_adapter<br/>narrow CLOB integration"]
  end

  subgraph Framework["Aptos framework dependencies"]
    Trading["0x5 AptosTrading primitives"]
    FA["Fungible Asset + Object + Event"]
  end

  User --> UI
  UI -->|read market data| API
  UI -->|extension mode payload| Wallet
  Wallet -->|signed transaction| REST
  UI -->|web mode build, simulate when available and sign| WebWallet
  WebWallet -->|signed transaction| REST
  UI -. chain views and confirmation .-> REST
  API --> Projection
  Projection -->|views and transactions| REST
  Projection -->|market snapshots| Quote
  Quote -->|quote, depth, candles| API
  Bot -->|maker and test transactions| REST
  REST --> Factory
  REST --> Router
  REST --> Launchpad
  REST -. registry views .-> Registry
  Factory -->|TOKEN/APT market registration| Registry
  Factory -->|initialize market engine| Router
  Factory --> FA
  Router --> Registry
  Router --> Book
  Book --> Clearing
  Clearing --> Vault
  Router --> Events
  Clearing --> Events
  Launchpad --> MemeConfig
  Launchpad --> FA
  Launchpad --> MemeAdapter
  MemeAdapter --> Registry
  MemeAdapter --> Router
  MemeAdapter --> Vault
  Book --> Trading
  Vault --> FA
```

### Architecture guarantees

- The selected client signer remains the only signer for user actions. Extension mode delegates to AIP-62; Web Wallet mode signs locally with the explicitly configured browser key. The quote API never receives private keys and does not submit user trades.
- The two signer modes are isolated. Web Wallet activation never changes Wallet Adapter configuration, and extension mode never reads the Web Wallet private key or RPC credential.
- Aptos ledger state is authoritative. The off-chain projection is a rebuildable read model derived from registry views and committed events.
- Market amounts stay as integer strings end to end. `price_scale`, `size_scale`, `tick_size`, and `lot_size` define deterministic conversion and order precision.
- Matching, balance movement, fees, slippage checks, and emitted events execute in one Aptos transaction and roll back together on abort.

### Frontend architecture and local updates

The trading UI is a standalone **React 19 + TypeScript + Vite** application. **TanStack Query** owns the server-state cache, the official **Aptos React Wallet Adapter** owns extension-wallet state, and KLineChart remains isolated behind a React component. This split prevents a slow RPC request from clearing unrelated screen data.

```mermaid
flowchart LR
  Shell["React application shell"] --> Markets["Market discovery query"]
  Shell --> Wallet["Aptos wallet provider"]
  Markets --> Active["Selected market state"]
  Active --> Header["Ticker query view"]
  Active --> Chart["Candle query and KLineChart"]
  Active --> Book["Depth query and order book"]
  Active --> Activity["Trades and personal orders queries"]
  Active --> Exchange["Swap and maker forms"]
  Exchange --> Tx["Wallet signed transaction"]
  Tx --> Invalidate["Invalidate affected query keys"]
  Invalidate --> Book
  Invalidate --> Activity
  Invalidate --> Balance["Vault balance query"]
  Invalidate --> Chart
```

Each panel has an independent query key and polling interval. Refetches keep the previous successful value on screen, structural sharing avoids rendering unchanged rows, and market/search transitions are non-blocking. A maker transaction writes its confirmed order into the `My orders` cache immediately, then reconciles it with the read service in the background. Vault deposits and withdrawals optimistically update the selected asset balance before chain reconciliation. Failed background reads report a status error without replacing cached depth, trades, candles, balances, or orders with an empty state.

The Vault manager derives its asset list from every discovered market. For each asset it shows `available`, `reserved` (locked by open maker orders), and their total. Withdrawals can only use `available` funds and always return to the currently active signer; cancelling or filling an order releases or settles its reserved collateral.

## Business Flow

The main business lifecycle covers token launch, market initialization, liquidity provisioning, taker execution, and market-data refresh.

```mermaid
flowchart TD
  Start(["Open trading application"]) --> Discover["Discover registered markets and precision"]
  Discover --> Launch{"Launch a new token?"}

  Launch -->|Yes| TokenInfo["Enter name, symbol, decimals,<br/>initial supply, icon and project URI"]
  TokenInfo --> Publish{"Creation channel"}
  Publish -->|Web UI step 1| PublishToken["Call compatible token_factory::publish_token<br/>with market creation disabled"]
  PublishToken --> CreateFA["Create Fungible Asset and mint initial supply"]
  CreateFA --> AddMarket{"Create TOKEN/APT market?"}
  AddMarket -->|Yes, web UI step 2| CreateMarket["Call token_factory::create_apt_market<br/>in a separate retryable transaction"]
  AddMarket -->|No| Select["Select active market"]
  Publish -->|CLI combined mode| CreateBoth["Call token_factory::create_token_and_apt_market<br/>atomically"]
  Publish -->|CLI split mode| CreateSplit["Call create_token, then create_apt_market"]
  CreateBoth --> Select
  CreateSplit --> Select
  CreateMarket --> Select
  Launch -->|No| Select

  Select --> Precision["Load base/quote decimals,<br/>tick size, lot size and taker fee"]
  Precision --> VaultState["Load Vault available and reserved balances"]
  VaultState --> Fund{"Move funds?"}
  Fund -->|Deposit| Deposit["Transfer a supported market token<br/>from signer to swap_vault"]
  Fund -->|Withdraw| Withdraw["Transfer available Vault funds<br/>back to the same signer address"]
  Fund -->|No| Action{"Choose trading action"}
  Deposit --> Action
  Withdraw --> Action

  Action -->|Maker| MakerInput["Enter side, price, size,<br/>GTC or POST_ONLY"]
  MakerInput --> Align["Validate tick and lot alignment"]
  Align --> Reserve["Reserve maker balance"]
  Reserve --> Resting["Place resting order in CLOB"]
  Resting -. cancel from My orders or by client ID .-> Release["Remove order and release remaining reserve"]
  Release --> Commit

  Action -->|Taker| QuoteRequest["Request exact-in or exact-out quote"]
  QuoteRequest --> Guard["Set limit price and<br/>min output or max input"]
  Guard --> IOC["Active signer submits IOC swap transaction"]

  Resting --> Match["Price-time order-book matching"]
  IOC --> Match
  Match --> Settle["Clearinghouse settles every fill,<br/>updates vault balances and charges fee"]
  Settle --> Rule{"Execution guarantees satisfied?"}
  Rule -->|No| Rollback["Abort and atomically roll back state"]
  Rule -->|Yes| Commit["Commit balances, order state and events"]
  Commit --> Project["Project order and swap events per market"]
  Project --> Refresh["Refresh depth, trades, quote and KLine candles"]
  Refresh --> Select
```

Maker orders remain in the book until filled or cancelled. Their collateral moves from Vault `available` to `reserved`, so it is not withdrawable while the order is open. Exact-in swaps use IOC semantics and may accept a partial fill only when the minimum-output guard still passes. Exact-out is currently buy-only: it requires the complete requested base amount and must stay within `max_amount_in`; otherwise the entire transaction aborts.

## Trade Execution Sequence

The following sequence shows the exact-in/exact-out taker path. Maker liquidity is already reserved in the vault and resting in the order book before matching starts.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant UI as Web UI
  participant API as Quote API
  participant Projection as Chain Projection
  participant Wallet as Extension Wallet
  participant WebWallet as Browser Web Wallet
  participant REST as Aptos REST / VM
  participant Router as swap_router
  participant Registry as Market Registry
  participant Book as 0x7 Order Book
  participant Settlement as Clearinghouse + Vault

  UI->>API: GET quote for market and limit price
  API->>Projection: Load current market snapshot
  Projection->>REST: Read registry and committed transactions
  REST-->>Projection: Market config, order events, swap events
  Projection-->>API: Bids, asks, trades, precision
  API-->>UI: Fill simulation, fee, output, worst price

  User->>UI: Confirm swap and slippage guard
  alt Extension Wallet mode
    UI->>Wallet: Send AIP-62 entry-function payload
    Wallet->>REST: Simulate and submit signed transaction
    REST-->>Wallet: Accepted transaction hash
    Wallet-->>UI: Submission result
  else Web Wallet mode
    UI->>WebWallet: Build transaction with official TS SDK
    WebWallet->>REST: Simulate transaction with configured RPC and key
    alt Simulation service responds
      REST-->>WebWallet: Simulation result
    else Simulation transport timeout or 5xx
      WebWallet->>WebWallet: Rebuild with preset gas and fresh expiration
    end
    WebWallet->>WebWallet: Sign locally with browser key
    WebWallet->>REST: Submit signed transaction
    REST-->>WebWallet: Accepted transaction hash
    WebWallet-->>UI: Confirmed transaction
  end
  REST->>Router: swap_exact_in or swap_exact_out
  Router->>Registry: Load assets, scales, tick, lot and fee
  Registry-->>Router: Immutable market configuration
  Router->>Book: Place IOC limit order

  loop Every matched maker order
    Book->>Settlement: Validate and settle fill
    Settlement->>Settlement: Move internal balances and collect fee
    Settlement-->>Book: Typed settlement receipt
  end

  Book-->>Router: Matched amounts and unfilled remainder
  alt Exact-out incomplete or slippage/input guard fails
    Router--xREST: Abort and roll back all transaction state
  else Execution guarantees pass
    Router->>Router: Emit SwapExecuted
    Router-->>REST: Commit transaction
  end

  UI->>REST: Poll transaction by hash
  REST-->>UI: Success or VM abort status
  Projection->>REST: Pull newly committed events
  UI->>API: Refresh depth, trades and candles
  API-->>UI: Updated multi-market read model
```

There are two consistency windows to keep in mind: transaction confirmation reflects the authoritative chain result immediately, while depth, trades, and KLine candles update after `ChainProjection` consumes the newly committed events. Clients should therefore confirm the transaction first and then refresh the read API.

## Key Dependencies

- `AptosTrading` at `0x5`: order IDs, order types, time-in-force, match details, and shared trading primitives.
- `AptosExperimental` at `0x7`: market, order placement, order book, and clearinghouse callback scaffolding used as the first implementation reference.
- `AptosFramework`: fungible asset, object, event, account, timestamp, and framework utilities.

## Modules

- `swap_market_registry`: implemented; creates and stores immutable FA market configuration.
- `token_factory`: implemented; provides explicit token-only, later market creation, and atomic token/APT market creation entry points while retaining mint authority.
- `swap_vault`: implemented; deposits and withdraws supported FAs and separates withdrawable balances from reserved maker collateral.
- `swap_clearinghouse`: implemented; validates orders and connects matching callbacks to vault settlement.
- `swap_router`: implemented; stores market engines and exposes exact-in IOC swaps, exact-out IOC buys, limit-order, cancellation, and best-price APIs.
- `swap_events`: implemented; provides the stable product and indexer event contract.
- `swap_math`: implemented; handles checked quote, fee, tick, and lot calculations.
- `test_faucet`: implemented and used by Localnet automation; creates tBASE/tQUOTE and funds both wallet and trading-vault balances.
- `meme_config`: implemented; stores the administrator, Controller Object,
  creation switch, launch templates, and CLOB graduation templates.
- `meme_registry`: implemented; assigns launch IDs and records deterministic
  Launch, Metadata, and creator identities.
- `meme_launchpad`: implemented; creates fixed-supply Meme assets, executes
  curve buys/sells, handles pause and fee claims, and performs permissionless
  atomic graduation.
- `meme_market_adapter`: implemented; narrowly authorizes the Meme Controller
  to create a CLOB market and deposit graduation liquidity.
- `meme_curve_math` and `meme_graduation_math`: implemented; provide checked
  curve quotes, fee conservation, fixed-point graduation pricing, and aligned
  initial order construction.
- `meme_events` and `meme_status`: implemented; define the stable Meme indexer
  contract and explicit launch lifecycle states.

## Runtime Interfaces

The Node.js service serves the production frontend bundle and the current read API from the same origin. With `DEPLOYMENT_CONFIG` set, it discovers markets from on-chain views and incrementally projects committed order and swap events. Without deployment configuration, quote/depth endpoints use `offchain/data/orderbook.example.json`; this snapshot mode is for API development and does not provide a connected trading UI.

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Service readiness and SQLite projection checkpoints/counts |
| `GET /v1/config` | Active deployment metadata used by the frontend |
| `GET /v1/markets` | Dynamically discovered markets and token metadata |
| `GET /v1/factory/next-ids` | Next token and market IDs for the two-step launch flow |
| `GET /v1/vault/balance?owner=...&asset=...` | Vault available and reserved balances |
| `GET /v1/markets/{id}/status` | Current market enabled state |
| `GET /v1/markets/{id}/depth` | Aggregated bids and asks |
| `GET /v1/markets/{id}/trades` | Recent projected swaps |
| `GET /v1/markets/{id}/orders?owner=...` | Signer's current open orders |
| `GET /v1/markets/{id}/candles` | Projected OHLCV candles |
| `GET /v1/markets/{id}/quote` | Exact-in buy or sell quote |
| `GET /v1/markets/{id}/quote/exact-out` | Fully fillable exact-out buy quote |
| `GET /v1/memes` | Paginated Meme launches with optional lifecycle filter |
| `GET /v1/memes/templates/{id}` | Governed launch and graduation template |
| `GET /v1/memes/{id}` | Launch identity, curve state, metadata, and CLOB link |
| `GET /v1/memes/{id}/quote` | On-chain curve buy or sell quote |
| `GET /v1/memes/{id}/trades` | Recent projected curve trades |
| `GET /v1/memes/{id}/progress` | Graduation progress and resulting market ID |

All chain-sized integers in the API are decimal strings. `NODE_API_KEY`/`APTOS_API_KEY` is added only to the off-chain service's upstream Aptos requests and is never returned to the browser.

## Wallet And Key Safety

- **Extension Wallet** is the default. The frontend sends an AIP-62 entry-function payload; the wallet owns construction, gas selection, preview/simulation, signing, and submission. AIP-62 does not provide a DApp `skipSimulation` switch.
- **Web Wallet** is an isolated test mode configured in **Settings**. The official Aptos TypeScript SDK builds, simulates when the endpoint is available, signs, and submits with the browser-stored Ed25519 key.
- Web Wallet RPC credentials and the private key are stored unencrypted in this origin's `localStorage`. Use only disposable Localnet/Devnet accounts and never a valuable key.
- Vault withdrawal has no arbitrary recipient parameter. Funds return only to the active signer, and reserved maker collateral must first be released by fill or cancellation.

## Repository Map

- `Move.toml`: Move package configuration and framework dependencies.
- `docs/architecture.md`: detailed architecture and execution flows.
- `docs/implementation-plan.md`: milestone breakdown.
- `docs/events.md`: stable event schemas and indexer guidance.
- `docs/security-review.md`: MVP security invariants, evidence, and follow-up work.
- `docs/multisig.md`: minimal Aptos native 3/5 package deployment, upgrade,
  protocol-fee custody, Treasury payout, and emergency-operation plan.
- `docs/meme-v2-security-audit.md`: Meme V2 package-wide audit scope, capability custody, source-hash gate, and external review checklist.
- `docs/meme-v2-devnet-canary.md`: restricted Devnet canary policy, two-phase creation window, and required evidence.
- `docs/meme-v2-recovery.md`: read-only status, guarded containment/recovery, Adapter revocation, and projection rebuild reconciliation.
- `docs/meme-v2-release.md`: readiness inventory plus the fail-closed final acceptance bundle, evidence contracts, approvals, and deterministic release digest.
- `docs/devnet.md`: compatible-network publication and transaction examples.
- `docs/devnet-docker.md`: host-side Devnet publication plus Docker frontend/backend/Bot operations.
- `docs/network-compatibility.md`: automated dependency gate and public-network status.
- `docs/bot.md`: shared Bot architecture, CLOB liquidity testing, and automated
  Meme launch/trade/graduation rotation.
- `docs/local-development.md`: one-command Localnet deployment and startup.
- `docs/scripts.md`: Localnet and Devnet script catalog, safe workflows, command
  examples, and write-operation boundaries.
- `scripts/create-test-market.sh`: interactive and batch Token/APT market creation for multi-market testing.
- `scripts/localnet-release.sh`: publish and verify the complete detached Localnet stack.
- `scripts/devnet-init.sh`: secure Devnet profile creation, public-address output, Faucet funding, and balance verification.
- `scripts/devnet-deploy.sh`: low-level Devnet publication with default offline audit admission and an explicit unaudited test override.
- `scripts/devnet-release.sh`: canonical Devnet publication, Meme initialization, verification, and optional runtime startup.
- `scripts/devnet-create-economic-template.sh`: simulate, preview, create or explicitly replace a governed Meme Economic Template on Devnet.
- `scripts/devnet-enable-meme-creation.sh`: preview admission checks and explicitly enable global Meme creation on Devnet.
- `scripts/devnet-start.sh`: validate and start an existing Devnet deployment with the combined API and frontend.
- `scripts/devnet-docker-start.sh`: start separate frontend/backend containers from an existing deployment.
- `scripts/devnet-docker-stop.sh`: stop Docker services and optionally remove Bot state.
- `scripts/devnet-docker-verify.sh`: verify the application, chain ID, CLOB/Meme modules, safety switches, and market discovery.
- `scripts/devnet-audit.sh`: prepare the immutable external-auditor handoff and
  verify final report bytes, findings, attestation, canary admission, and the
  read-only Devnet release preflight.
- `scripts/multisig-build-payload.sh`: build chain-bound Package, admin, and
  Treasury payload manifests without accessing Owner keys.
- `scripts/multisig-proposal.sh`: preview or submit one independently verified
  Owner propose/verify/approve/execute operation.
- `scripts/multisig-localnet-rehearsal.sh`: create an isolated native 3/5
  multisig and verify package publication, admin quorum, APT/FA Treasury
  transfers, state restoration, and private-key-free evidence on Localnet.
- `offchain/`: Node.js read API, durable SQLite CLOB/Meme projections, BigInt
  quote/depth engine, verified backup/restore CLI, Bot, OpenAPI file, and
  PostgreSQL scale-out schema.
- `offchain/bot/`: shared Aptos Bot runtime plus independent CLOB
  liquidity/test-trading and Meme launch/curve/graduation workers.
- `frontend/`: standalone React 19/TypeScript/Vite application with TanStack Query local updates, Aptos Wallet Adapter, KLineChart, Vault management, token launch, maker, cancellation, and depth interfaces.
- `TODO.md`: actionable engineering backlog.
- `CONTRIBUTING.md`: contribution rules for AI and human collaborators.
- `sources/README.md`: implemented Move module inventory and hardening status.
- `tests/README.md`: test strategy and expected scenarios.

## Development Commands

From `aptos-move/aptos-clob-swap`:

```bash
aptos move compile --named-addresses aptos_clob_swap=<your_address>,aptos_meme_launch_v2=<your_address>
aptos move test --named-addresses aptos_clob_swap=<your_address>,aptos_meme_launch_v2=<your_address>
```

From the repository root, when using the Aptos Core toolchain or a locally built CLI:

```bash
./target/debug/aptos move compile --package-dir aptos-move/aptos-clob-swap --named-addresses aptos_clob_swap=<your_address>,aptos_meme_launch_v2=<your_address>
./target/debug/aptos move test --package-dir aptos-move/aptos-clob-swap --named-addresses aptos_clob_swap=<your_address>,aptos_meme_launch_v2=<your_address>
cargo test -p aptos-framework
```

Install JavaScript dependencies and run the complete off-chain/frontend test suite:

```bash
npm ci --prefix offchain
npm ci --prefix frontend
npm --prefix offchain test
```

The test command runs the Node tests, Vitest frontend component tests, TypeScript check, and production frontend build. To run only the snapshot-backed reference API, without a connected chain UI:

```bash
npm --prefix offchain start
```

For frontend hot reload, first run a configured API in one terminal:

```bash
DEPLOYMENT_CONFIG="$(pwd)/.devnet/deployment.json" node offchain/src/server.js
```

Then run Vite in another terminal and open `http://127.0.0.1:5173`:

```bash
npm --prefix frontend run dev
```

Vite proxies `/v1` and `/health` to `http://127.0.0.1:3000`. Use `.localnet/deployment.json` instead when developing against Localnet.

Publish and verify a fresh complete Localnet release, including the API,
frontend, funded Bot, CLOB test market, and Meme V2:

```bash
./scripts/localnet-release.sh
```

The release command runs detached. Use `./scripts/local-dev.sh` for foreground
development and `./scripts/localnet-release.sh --contracts-only` when only the
node and Move package are needed. See `docs/local-development.md`.

Start an existing Devnet deployment:

```bash
export NODE_API_KEY="<your Aptos API key>"
./scripts/devnet-start.sh
```

Run the fail-closed Devnet release preflight without reading a profile:

```bash
./scripts/devnet-release.sh --preflight-only
```

After the independent audit attestation and findings register are finalized,
publish the combined package and initialize Meme V2 with creation closed:

```bash
./scripts/devnet-release.sh
```

For an explicitly unaudited Devnet test deployment, bypass only the independent
audit admission:

```bash
./scripts/devnet-release.sh --skip-audit
```

This still checks Devnet ABIs, compiles and tests Move, initializes Meme V2
with creation closed, and verifies the deployment. The generated deployment
metadata records `releaseMode: "devnet-unaudited"` and `auditSkipped: true`.
Never promote or describe this build as audit-approved.

Add `--start-host` for the host runtime or `--start-docker --port 3300
--bind 0.0.0.0` for Docker Compose. The low-level write-mode
`devnet-deploy.sh` enforces the same default admission and accepts the same
explicit Devnet-only override.

See `docs/devnet.md` for profile management, Faucet funding, frontend startup,
market creation, and post-deployment verification.

Publish the contract on Devnet and run frontend/backend in Docker:

```bash
cp .env.devnet.example .env.devnet
export NODE_API_KEY="<optional provider API key>"
./scripts/devnet-release.sh --start-docker --bind 0.0.0.0 --port 3300
```

To publish an unaudited Devnet test build and start Docker in one command:

```bash
./scripts/devnet-release.sh \
  --skip-audit \
  --start-docker \
  --bind 0.0.0.0 \
  --port 3300
```

The publisher private key remains in the ignored host profile. The Docker
deployment mounts only public deployment metadata and runtime secret files.
See `docs/devnet-docker.md` for the complete runbook and optional Bot profile.

No framework `.move` source is modified by this package. If future work changes files under `aptos-move/framework/`, rebuild cached packages as required by the repository instructions.

## Current Status

Implemented and tested: the Move MVP, stable event contract, dynamic market
registry, precision-aware tokens, Vault deposit/withdraw/reserve flows,
exact-in and exact-out-buy swaps, maker orders and cancellation, bounded chain
projection, durable SQLite CLOB/Meme projection checkpoints, quote/depth/trade/
candle/open-order APIs, React trading frontend, Localnet automation, Devnet
workflows, isolated Extension/Web Wallet modes, and bounded trading/liquidity
Bot. SQLite operations include online verified backup, guarded restore,
checkpoint-aware event retention, and backup-first offline compaction.

This is not yet a production DEX. CLOB and Meme events persist in a
single-process SQLite read model with bounded retained trade history.
`offchain/schema.sql` remains the multi-replica PostgreSQL design target.
Production-readiness work still includes a scalable highly available indexer,
independent Move/security review, operational monitoring and recovery, load/gas
testing, and resolution of the current upstream AptosConnect/`uuid` moderate
dependency advisories.

## Meme Launch V2 Documentation

Meme Launch V2 is implemented in an isolated source subdirectory of the same
Move package and published at the same address as the CLOB. The following
documents cover its architecture, economics, UX, audit scope, deployment
evidence, and release gates.

- [Package and integration design](docs/meme-v2-package-design.md)
- [Implementation TODO](docs/meme-v2-todo.md)
- [Acceptance plan](docs/meme-v2-acceptance.md)
- [Economic baseline](docs/meme-v2-economics.md)
- [Threat model](docs/meme-v2-threat-model.md)
- [Lightweight SQLite projections](docs/sqlite-projections.md)
- [Meme Launchpad and CLOB UX](docs/meme-v2-frontend-ux.md)
- [Devnet target evidence](docs/meme-v2-devnet-target.md)
- [Gas baseline](docs/meme-v2-gas.md)
- [Release acceptance gate](docs/meme-v2-release.md)
