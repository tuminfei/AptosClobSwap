# Meme Launch V2 Security Audit Handoff

Status: **READY FOR EXTERNAL REVIEW**. This document and its automated gates
prepare a stable review target; they do not constitute an independent security
audit or production approval.

## Unified Devnet Audit Command

The host-side wrapper keeps audit preparation separate from independent
approval while providing one fail-closed entry point:

```bash
scripts/devnet-audit.sh prepare
```

Use `--install` when `offchain/node_modules` is absent. The command builds the
clean Move audit manifest, validates the threat model, creates the immutable
auditor handoff, and verifies every inventoried byte. It prints the exact
read-only directory that must be sent to the independent auditor.

After the auditor returns a finalized report, findings register, and approved
attestation, place the real report in protected storage and verify its actual
bytes and every release binding. The path below is an example and must be
replaced with the file returned by the independent auditor:

```bash
scripts/devnet-audit.sh verify \
  --report /secure/reviews/meme-v2-final-audit.pdf
```

`verify` checks the report SHA-256 against both external JSON records, validates
closed findings, runs immutable-handoff and canary admission checks, then runs
`devnet-release.sh --preflight-only`. A successful online verification writes
`.audit/devnet-audit-verification.json` and prints the exact release command.
`--offline-only` omits Devnet RPC/ABI checks and therefore never marks the
release ready. The wrapper cannot populate or sign an auditor decision, read a
Publisher key, submit a transaction, or skip audit admission.

## Freeze The Review Target

The complete `AptosClobSwap` Move package is in scope. Meme V2 uses
`public(package)` signer factories and shares the package with the CLOB modules,
so reviewing only `sources/aptos_meme_launch_v2/` would omit part of the actual
trust boundary.

Generate the immutable source inventory from a clean Move tree:

```bash
cd offchain
npm run audit:meme-v2
```

The command writes `.audit/meme-v2-security-manifest.json`. It records the Git
commit, every `Move.toml`/`sources/**/*.move` SHA-256, a combined source hash,
the sensitive capability caller gate, and the validated
`meme-v2-threat-model-v1` SHA-256. It refuses an uncommitted Move scope;
`--allow-dirty` is only for internal preparation and marks the result ineligible
for release. Validate the threat model independently with:

```bash
npm run check:meme-v2-threat-model
```

The model, data-flow boundaries, risk scoring, controls, and residual risks are
documented in `docs/meme-v2-threat-model.md`.

## Prepare The Auditor Handoff

Export the reviewed Move files directly from the Git commit recorded in the
clean manifest:

```bash
cd offchain
npm run prepare:meme-v2-audit-handoff
```

The command never copies mutable Move files from the working tree. It retrieves
all 17 scoped files from the frozen commit, verifies every byte and the combined
source bundle SHA-256, then adds the exact audit manifest, threat model, audit
guides, attestation template, and findings template. Files are created read-only
inside an ignored, owner-only `.audit/handoff/<digest>/` directory. Existing
files are never overwritten.

Before sending the directory to an auditor, and again after receiving it:

```bash
npm run check:meme-v2-audit-handoff -- \
  --handoff-dir ../.audit/handoff/<digest>
```

Verification checks the handoff manifest checksum, all inventoried bytes, the
original source bundle hash, and rejects missing, additional, or symbolic-link
entries. The printed handoff manifest SHA-256 is the transport integrity
identifier; it does not replace the auditor's source bundle and report
attestations. `npm run check:meme-v2-readiness` automatically discovers a
handoff whose embedded audit manifest matches the current clean manifest and
keeps it in the local preparation group, never the external approval group.

## Trust Boundaries

| Capability or asset | Custody | Intended use |
| --- | --- | --- |
| Config controller `ExtendRef` | `meme_config::Config` | Generate the package controller signer for launch object creation and protocol-fee custody |
| Launch `ExtendRef` | `meme_registry::LaunchIdentity` | Generate only the signer for its deterministic launch object |
| Meme `TransferRef` | Metadata-owned `MemeTransferController` | Curve transfers before graduation; destroyed during graduation or cancellation |
| Meme `BurnRef` | Metadata-owned `MemeBurnController` | Cancel an untraded launch; destroyed on the first successful buy |
| Adapter authorization | `meme_market_adapter::AdapterState` | Permit only the Meme controller to create and seed a CLOB market |
| Curve APT reserve | Launch object's primary store | Pay valid sells and seed graduation liquidity |
| Creator/protocol fees | Launch/controller primary stores | Claim only through their explicit recipient and authorization rules |
| CLOB collateral | `swap_vault` under the launch owner | Back initial post-graduation orders and subsequent settlement |

The lexical caller gate is a regression guard, not a substitute for Move Prover
or manual review. An auditor must still inspect capability construction, storage,
destruction, authorization, and every package upgrade path.

## Required Security Properties

1. Supply remains fixed after creation; no mint capability survives.
2. Users cannot transfer the Meme FA before `CLOB_ACTIVE`.
3. Curve buy/sell accounting is monotonic, fee bounded, overflow safe, and cannot
   pay more APT than the launch object holds.
4. A cancelled launch cannot trade or graduate.
5. Graduation happens at most once and only after its configured threshold.
6. Adapter entry points reject every signer except an authorized integrator.
7. Graduation atomically creates the expected token/APT market, moves reserves,
   deposits vault collateral, and places only precision-aligned initial orders.
8. Failure at any graduation step rolls back all state and asset movement.
9. Creator and protocol fee claims cannot withdraw curve or CLOB collateral.
10. Pause and emergency-pause transitions cannot bypass authorization or restore
    an invalid prior state.
11. No other package module can acquire the controller signer, launch signer,
    TransferRef, BurnRef, or Adapter privileges.
12. Compatible upgrades cannot add a new privileged caller without failing the
    source manifest and caller gate review.
13. Indexer projection is replay safe, version ordered, and never treated as
    authority over chain state.

## Adversarial Review Matrix

| Area | Required cases |
| --- | --- |
| Curve math | zero/min/max input, reserve boundary, fee rounding, repeated buy/sell cycles, `u64`/`u128` overflow |
| Slippage and deadlines | stale deadline, minimum output, maximum input, threshold-crossing transaction |
| Capability leakage | direct and transitive package calls, object signer forgery attempts, duplicate ref generation, post-destruction use |
| Graduation | concurrent callers, partial ladder failure, pre-existing market, disabled market, insufficient reserve, invalid template |
| Adapter | unauthorized signer, revoked integrator, wrong quote asset, repeated market/deposit calls |
| Accounting | reserve versus store balance, fee conservation, vault available/reserved balance, fill/cancel settlement |
| Operations | creation pause, launch emergency pause/resume, Adapter revocation, index rebuild, transaction replay |

## External Findings Register

Copy `docs/templates/meme-v2-audit-findings.json` into the ignored release
workspace and record every independent finding there. The register binds the
frozen source bundle and audit report SHA-256. Finding IDs must remain stable
across remediation rounds.

Supported statuses are:

- `open`: confirmed and not yet remediated.
- `fixed`: remediated and independently retested.
- `rejected`: reviewed and determined not to be a valid finding.
- `duplicate`: reviewed and linked to another finding.

Every `fixed` entry requires the exact fix Git commit, retest evidence SHA-256,
independent retester identity, and retest timestamp. Rejected and duplicate
entries require a reviewed rationale. Open P3 observations are recorded but do
not block the release; every open P0, P1, or confirmed P2 blocks it.

Validate the working register with:

```bash
cd offchain
npm run check:meme-v2-audit-findings -- \
  --register ../.release/meme-v2-audit-findings.json \
  --source-bundle-sha256 <frozen-source-sha256> \
  --audit-report-sha256 <independent-report-sha256>
```

After the register is final, compute the SHA-256 over its exact bytes. The
independent auditor must place that digest in
`meme-v2-audit-attestation.json.findingsRegisterSha256`, alongside the frozen
Move source bundle, threat model, and audit report digests. The final release
gate independently reloads the register, derives its open counts, and rejects a
release record whose manually entered counts do not match.

`MV2-904` remains open until an independent reviewer signs the frozen source
bundle hash. `MV2-905` remains open until all P0/P1 and accepted P2 findings are
fixed, regression tested, and independently retested.
