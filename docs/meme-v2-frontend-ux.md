# Meme Launchpad And CLOB UX

## Product Decision

Meme launches and ordinary Swap markets share one application shell, wallet,
asset identity, and market destination, but they do not share one execution
form.

- Before graduation, the asset uses the bonding curve. The primary action is an
  exact-in curve buy or sell with a live on-chain quote, minimum output, and
  deadline.
- During graduation, trading actions are replaced by transition state. The
  contract atomically creates locked liquidity and initial CLOB orders.
- After graduation, the curve form disappears. The primary action opens the
  existing CLOB terminal, where Swap, maker orders, order-book depth, trades,
  and candles already work.

This keeps the asset journey continuous without implying that curve reserves
and CLOB orders are the same liquidity model.

```mermaid
flowchart LR
  Discover["Launchpad discovery"] --> Detail["Meme identity and governed terms"]
  Detail --> Curve["Curve market\nBuy / Sell"]
  Curve --> Threshold["Graduation threshold"]
  Threshold --> Transition["Atomic graduation\nLocked liquidity + initial orders"]
  Transition --> CLOB["Existing CLOB market"]
  CLOB --> Swap["Swap exact-in / exact-out"]
  CLOB --> Maker["Maker limit orders"]
```

## Information Architecture

The application navigation remains compact:

| View | Responsibility |
|---|---|
| Dashboard | Aggregate activity across CLOB markets |
| Trade | Professional CLOB terminal |
| Launchpad | Meme discovery, creation, curve trading, and graduation handoff |
| Guide | New-user operational workflows |

The header calls the original Fungible Asset flow **Token factory**. Meme
creation stays inside **Launchpad**. The labels make the two products explicit:

- **Token factory** creates a normal FA and optionally a direct APT market.
- **Create meme** uses a governed fixed-supply template and starts on a curve.

## Launchpad Layout

The desktop page uses a dense three-column trading layout:

1. **Launch list**: status, progress, search, sorting, and selection.
2. **Asset detail**: identity, lifecycle, graduation progress, reserves, fees,
   liquidity result, and historical curve fills.
3. **Action panel**: curve trading before graduation, transition status during
   graduation, or CLOB handoff after graduation.

The summary band shows indexed launches, active curves, graduated CLOB markets,
and APT currently held by the visible curves. These are operational metrics,
not marketing cards.

At tablet widths the action panel moves below the detail. On mobile the list,
detail, and action panel become one vertical flow; lifecycle steps and metric
grids collapse without horizontal text overlap. Wide trade tables remain
horizontally scrollable.

## Creation UX

Creation reads `meme_config::template_info` and
`meme_config::graduation_template_info` through
`GET /v1/memes/templates/{template_id}`.

Before signing, the dialog shows:

- fixed supply and decimals;
- virtual APT reserve and graduation target;
- curve fee and creator fee share;
- CLOB taker fee and locked-liquidity allocation;
- initial order count and precision parameters.

The submit action remains disabled for a missing or disabled template. The
frontend does not allow users to edit governance-controlled economics.

## Trading States

| Launch state | Main panel | Allowed action |
|---|---|---|
| `created`, `curve_active` | Curve quote and trade | Buy; sell when active |
| `buy_paused` | Curve quote and trade | Sell only |
| `graduating` | Atomic-transition status | Wait for indexed CLOB market |
| `clob_active` | CLOB handoff | Open linked market terminal |
| `cancelled`, `emergency_paused` | Disabled curve panel with reason | No trade |

All transaction signing continues through the selected Extension Wallet or Web
Wallet. The read API never receives a private key.

## Query And Cache Boundaries

- Launch list: refresh every 10 seconds.
- Selected launch, curve trades, and quotes: refresh every 5 seconds or faster
  for quote input.
- Governed template: cache for 60 seconds.
- Successful curve trade: invalidate only launch list, selected launch, its
  trades, and connected wallet balances.
- CLOB handoff: select the linked `marketId`, save it as the active market, and
  switch to the existing Trade view.

## Follow-Up Enhancements

The current implementation establishes the correct lifecycle and execution
boundaries. Later iterations can add URL-addressable launch/market routes, a
paginated template catalog, holder distribution, and a curve price chart after
the index API exposes normalized price points. These additions should reuse the
same phase-aware page instead of introducing a second trading application.
