# Meme Launch V2 Devnet Canary

Status: **automation ready, canary not yet executed**.

The Devnet canary is a short, low-exposure operational exercise. It is not a
substitute for independent security review and must not be treated as production
approval.

## Restricted Policy

The reviewed example is `config/meme-v2.devnet-canary.json` and must declare
`policy: devnet-canary-v1`.

| Guard | Limit |
| --- | --- |
| Template namespace | `9000..9999` |
| Real APT graduation threshold | At most `10,000,000` octas (`0.1 APT`) |
| Virtual APT reserve | At most `100,000,000` octas |
| Curve fee | At most `300 bps` |
| Creator share of curve fee | At most `5,000 bps` |
| CLOB taker fee | At most `100 bps` |
| Graduation liquidity | `5,000..8,000 bps` |
| Initial ladder | At most 2 orders per side |

Validate and record the exact config digest:

```bash
cd offchain
npm run check:meme-v2-canary -- \
  --config ../config/meme-v2.devnet-canary.json
```

## Two-Phase Deployment

Prerequisites:

- The independent auditor has signed the current clean source bundle hash.
- P0/P1 and accepted P2 audit findings satisfy `MV2-905`.
- The Devnet publisher profile is funded and the `0x5`/`0x7` network ABI gate
  passes.
- Operators have agreed on the test accounts, maximum spend, start time, stop
  time, and emergency owner.

Run the same offline admission gate used by the deployment script:

```bash
cd offchain
npm run check:meme-v2-canary-admission -- \
  --canary-config ../config/meme-v2.devnet-canary.json
```

Admission requires the clean manifest, independent attestation, finalized
findings register, and matching frozen handoff under their default `.audit/`
and `.release/` paths. It compares the current `Move.toml` and `sources/`
against the audited Git commit, while allowing unrelated frontend, offchain, or
documentation commits. It performs no RPC request and reads no signer profile.

First publish and configure while creation remains closed:

```bash
./scripts/meme-v2-deploy.sh \
  --network devnet \
  --canary \
  --config ./config/meme-v2.devnet-canary.json
```

For every write-mode `--canary` invocation, `meme-v2-deploy.sh` reruns admission
before Aptos CLI compilation, profile access, RPC access, or transaction
submission. Missing approval, open P0/P1/P2 findings, a changed Move scope,
stale handoff, or digest drift fails closed. The read-only `--check-only` mode
may still inspect an existing deployment without presenting audit approval.

Inspect `.devnet/meme-v2-deployment.json`. It must contain
`deploymentMode: devnet-canary`, `canaryPolicy`, and the reviewed
`canaryConfigSha256`. The deployment gate compares every launch and graduation
template value with the new on-chain template View functions.

Prepare the operator record while creation is still closed. Supply only public
Devnet account addresses:

```bash
cd offchain
npm run prepare:meme-v2-canary-run -- \
  --deployment ../.devnet/meme-v2-deployment.json \
  --actor 0x<operator-address> \
  --actor 0x<trader-address>
```

The preparation command reruns canary admission and writes a new owner-only
`.devnet/meme-v2-devnet-run.json`. It never overwrites an existing run. Its
schema-v2 `bindings` lock the audited Git commit, source bundle, exact audit
manifest/attestation/findings bytes, canary config, deployment ledger,
Package/Controller addresses, and actor set. Do not edit `bindings`; operators
only replace the pending time window, observations, reviewer names, and
transaction hashes.

Open the short creation window only after the first gate is reviewed:

```bash
./scripts/meme-v2-deploy.sh \
  --network devnet \
  --canary \
  --skip-publish \
  --enable-creation \
  --config ./config/meme-v2.devnet-canary.json
```

Close creation immediately after the agreed test window by rerunning the same
command without `--enable-creation`.

## Required Exercise

Record transaction hashes and ledger versions for:

1. Meme creation and pre-graduation transfer rejection.
2. Curve buy, sell, deadline rejection, and slippage rejection.
3. Admin buy pause and per-launch emergency pause/resume.
4. Threshold buy plus automatic graduation.
5. Permissionless graduation retry.
6. Post-graduation CLOB maker order, IOC fill, cancellation, and Vault withdraw.
7. Adapter integrator revocation, rejected graduation, and reauthorization.
8. Backend index reset/rebuild followed by chain/View reconciliation.
9. Closing the global creation switch.

The evidence record must include the Git commit, audit source bundle hash,
canary config hash, package/controller addresses, Chain ID, account addresses,
Gas report, transaction hashes, failures observed, and operator sign-off.

## Build Verified Evidence

Fill the prepared run record with the exact start/end timestamps, retained
failure/reconciliation observations, and all 16 committed transaction hashes.
`docs/templates/meme-v2-devnet-run.json` documents the schema but must not
replace the bound record created above. Never add private keys or API
credentials to this run record.

After the creation window is closed and the Controller Adapter is authorized,
build evidence directly from Devnet REST:

```bash
cd offchain
npm run build:meme-v2-devnet-evidence -- \
  --deployment ../.devnet/meme-v2-deployment.json \
  --audit-manifest ../.audit/meme-v2-security-manifest.json \
  --canary-config ../config/meme-v2.devnet-canary.json \
  --run ../.devnet/meme-v2-devnet-run.json \
  --api-key-file ../.devnet/node-api-key
```

`--api-key-file` is optional. The command is read-only and performs local
preflight before any network request. API keys are sent only to the official
`api.devnet.aptoslabs.com` hostname by default. A third-party HTTPS RPC requires
an explicit, exact `--allow-rpc-host <hostname>` approval. It downloads each
transaction by hash, then verifies:

- The schema-v2 run bindings still match the exact audit manifest, deployment,
  and canary config before the first RPC request.
- The declared sender is one of the canary actors.
- The Package/module/function and required event match the scenario.
- Pause/recovery boolean arguments and event state are correct.
- Every transaction committed inside the declared exercise window.
- Devnet Chain ID is `243`, creation is closed, and Adapter authorization is
  restored.
- Gas is measured from committed transactions and automatic graduation retains
  at least 30% headroom.

The default outputs are `.devnet/meme-v2-devnet-canary-evidence.json` and
`.devnet/meme-v2-devnet-gas-report.json`. Failed verification writes a blocked
evidence report but does not issue a passing record.

Passing canary evidence carries the audit manifest, attestation, and findings
register SHA-256 values from the bound run. The final release gate compares
them with the exact eight release artifacts, preventing evidence from a
different audit review from being reused.

`MV2-906` stays open until this exercise is run against Devnet and the evidence
record is reviewed.
