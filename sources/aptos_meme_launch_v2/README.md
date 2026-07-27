# Aptos Meme Launch V2 Modules

`aptos_meme_launch_v2::*` is the logically isolated module group for
fixed-supply Meme launches, bonding-curve trading, and atomic graduation into
Aptos CLOB Swap. It lives in the `AptosClobSwap` Move package and is compiled
and published with the CLOB modules from the repository root `Move.toml`.

The package is under active implementation. Its architecture, backlog, and
acceptance gates are maintained in:

- `../../docs/meme-v2-package-design.md`
- `../../docs/meme-v2-todo.md`
- `../../docs/meme-v2-acceptance.md`

The module dependency direction is intentionally one way:

```text
aptos_meme_launch_v2::* -> aptos_clob_swap::* -> AptosExperimental/AptosTrading
```

Implemented foundations:

- governed launch templates with no production default;
- deterministic Launch and Metadata object addresses;
- fixed maximum supply minted once into the Launch store;
- no persisted `MintRef`;
- private transfer and temporary burn capabilities;
- dispatchable transfers locked until `CLOB_ACTIVE`.
- constant-product buy/sell quotes with checked arithmetic and fee splitting;
- APT FA curve settlement with physically separated reserve and fee stores;
- slippage/deadline protection and untraded launch cancellation.
- fixed-point graduation pricing and an aligned 4 bid + 4 ask ladder;
- permissionless atomic CLOB graduation, Launch-owned locked Vault liquidity,
  and destruction of the protocol `TransferRef`.
- an opt-in atomic threshold-buy-and-graduate path;
- post-graduation CLOB buy/sell, order cancellation, and Vault withdrawal
  integration coverage.
- 1,000-step curve-math and 250-step two-account real-FA randomized
  conservation tests.
- governance buy pause, recoverable emergency pause, and isolated creator /
  protocol fee claims.

The creation switch is disabled by default. Production economics remain
unfrozen. Production deployments must keep creation disabled.

For a compatible upgrade from an earlier CLOB package, the package
administrator must call `meme_config::initialize_templates`,
`meme_config::initialize_graduation_templates`, and then
`meme_registry::initialize_registry`. Fresh deployments initialize all
resources automatically.

Deployment and verification are driven from the package root:

```bash
cd aptos-move/aptos-clob-swap
./scripts/meme-v2-deploy.sh \
  --network local \
  --config /absolute/path/to/reviewed-meme-v2.json
```

The config shape is documented by
`../../config/meme-v2.schema.example.json`. It deliberately
contains placeholders rather than production economics. The deployment uses
one publisher profile and one package address, initializes modules added by a
compatible upgrade, authorizes only the derived Controller Object, and leaves
creation disabled unless `--enable-creation` is explicitly supplied after all
ABI and state gates pass.
