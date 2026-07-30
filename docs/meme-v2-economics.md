# Meme V2 Economic Baseline

`economic-model-v1` is the first reproducible economic parameter baseline for
Meme Launch V2. It is a simulation and engineering baseline, not a Mainnet
approval. Independent economic and security review remains required before
production use.

## Reproduce

From `offchain/`:

```bash
npm run simulate:meme-v2-economics
```

The command reads `config/meme-v2.economics-v1.json`, applies the same integer
division, fee rounding, tick alignment, and lot alignment used by the Move
modules, then writes `docs/evidence/meme-v2-economics-v1.json`. The report binds
the exact input bytes with SHA-256.

To evaluate a candidate without replacing the reviewed evidence:

```bash
npm run simulate:meme-v2-economics -- \
  --config /absolute/path/to/candidate.json \
  --output /absolute/path/to/candidate-report.json
```

## Create The Template On Devnet

After the latest combined package is published and Meme V2 is initialized,
preview the Economic Template operation without submitting transactions:

```bash
./scripts/devnet-create-economic-template.sh
```

The script validates the economic simulation, Devnet chain and imported ABIs,
the deployed `meme_config` ABI, publisher/admin profile identity, gas balance,
closed global creation switch, and whether Template ID `1` already exists. It
prints the exact confirmation needed for write mode:

```bash
./scripts/devnet-create-economic-template.sh \
  --apply \
  --confirm create-economic-template:1
```

Replacing an existing Template ID is intentionally separate:

```bash
./scripts/devnet-create-economic-template.sh \
  --replace \
  --apply \
  --confirm replace-economic-template:1
```

Write mode uses three transactions: save the Launch Template disabled, save
the Graduation Template, then enable the Launch Template. A failure before the
last transaction therefore leaves the new economics unavailable for launch.
Global Meme creation remains closed. The script writes the deterministic
simulation and private-key-free deployment evidence under `.devnet/`.

## Frozen Inputs

| Parameter | Atomic value | Human interpretation |
| --- | ---: | --- |
| Fixed supply | `1,000,000,000,000,000` | 10,000,000 Meme at 8 decimals |
| Virtual APT reserve | `10,000,000,000` | 100 APT |
| Graduation APT threshold | `5,000,000,000` | 50 net APT |
| Creation fee | `0` | `create_meme` currently charges no APT |
| Curve fee | `100 bps` | 1% |
| Creator share of curve fee | `2,000 bps` | 20% of the curve fee |
| Graduation liquidity | `8,000 bps` | 80% per inventory side |
| CLOB taker fee | `30 bps` | 0.30% |
| Initial ladder | `4 bid + 4 ask` | Eight POST_ONLY orders |
| Ladder spacing | `100 bps` | Rounded up to the next valid tick |

The simulation advances the curve in gross 1 APT steps. The final step is
reduced so the real APT reserve reaches the graduation threshold exactly after
Move-compatible fee rounding.

The creation fee is deliberately frozen at zero because the current
`create_meme` entry function does not debit APT. The simulator rejects a
non-zero value so an economic proposal cannot claim a fee that the contract
does not enforce.

## Baseline Result

| Result | Value |
| --- | ---: |
| Trades to graduation | 51 |
| Gross buyer APT | `50.50505050 APT` |
| Net graduation reserve | `50 APT` |
| Total curve fees | `0.50505050 APT` |
| Protocol fee | `0.40404040 APT` |
| Creator fee | `0.10101010 APT` |
| Meme sold on curve | about `3,333,333.33333311` |
| Meme remaining for graduation | about `6,666,666.66666689` |
| CLOB anchor | `2,240` fixed-point units |
| Initial orders | 8 |

The 1 APT round-trip probe returns `0.9801 APT`, a loss of `0.0199 APT`.
This confirms that the integer implementation and two fee applications do not
create a profitable immediate buy/sell cycle.

## Required Checks

The report fails unless all checks pass:

1. The graduation threshold is reached exactly.
2. Protocol and creator fee shares equal total curve fees.
3. The constant-product invariant never moves backwards.
4. The round-trip probe is not profitable.
5. The initial ladder contains exactly eight orders.
6. Every price and size is aligned to market tick and lot size.
7. Bid and ask reservations stay within their respective liquidity budgets.
8. Quote and base inventories both retain a positive buffer.

Sensitivity points at 25, 50, and 100 APT are included in the evidence. Higher
thresholds must increase gross cost and anchor price while reducing the token
reserve remaining at graduation.
