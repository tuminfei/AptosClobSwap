# Meme Launch V2 Release Acceptance

Status: **automation ready, release blocked by external evidence**.

The final gate is offline and fail-closed. It does not deploy, sign Aptos
transactions, read private keys, or turn an incomplete review into approval.
It binds the reviewed source, Devnet configuration and operational evidence
into one deterministic SHA-256 acceptance digest.

## Readiness Inventory

Before collecting or reviewing the final bundle, refresh the clean Move audit
manifest and run the non-signing readiness inventory:

```bash
cd offchain
npm run audit:meme-v2
npm run check:meme-v2-readiness -- --allow-blocked
```

The inventory validates the economic model, threat model, restricted canary
configuration, Devnet target snapshot, Localnet Gas and recovery rehearsals,
clean audit manifest, and a byte-verified frozen audit handoff. It reports
independent audit and real Devnet
artifacts separately, so Localnet rehearsal evidence cannot accidentally
satisfy a release requirement. Omit `--allow-blocked` in CI when missing
release evidence should fail the job; add `--json` for machine-readable output.

Even when the inventory reports `final-acceptance-ready`, the authoritative
`check:meme-v2-release` command below must still validate the complete bundle
and issue the acceptance digest.

## Blocking Preconditions

Do not prepare an approved record until all of these are true:

1. `MV2-904`: an independent auditor approved a clean, frozen source bundle.
2. `MV2-905`: open P0, P1, and accepted P2 findings are all zero.
3. `MV2-906`: the restricted Devnet canary completed and creation is closed.
4. `MV2-907`: containment, recovery, and projection rebuild completed on Devnet.
5. The Devnet Gas report covers every required transaction and automatic
   graduation retains at least 30% headroom.

Localnet evidence is useful rehearsal material but cannot satisfy this gate.

## Prepare The Immutable Bundle

Prepare the ignored, owner-only release workspace with the non-destructive
helper:

```bash
cd offchain
npm run prepare:meme-v2-release
```

The command copies only known JSON inputs, rejects credential-bearing keys,
uses verified `.devnet` evidence in preference to placeholders, and never
overwrites an existing review artifact. Run it again after canary evidence or
the deployment record is generated; unchanged and manually edited files remain
untouched. Add `--require-complete` in CI when every generated source must
already exist.

The workspace is `.release/` by default and is excluded from Git. Keep it
outside tracked source, and copy reviewed artifacts into it rather than
referencing mutable working files.

The audit manifest contains the validated threat model SHA-256. Copy that value
into `meme-v2-audit-attestation.json`; the independent auditor must sign the
same threat model reviewed alongside the frozen Move source bundle. Record
every report finding in `meme-v2-audit-findings.json`, validate it with
`npm run check:meme-v2-audit-findings`, and place the SHA-256 of its exact bytes
in the attestation's `findingsRegisterSha256` field.

Replace every `PENDING` value from signed reports and reviewed Devnet results.
Do not place an Aptos profile, private key, mnemonic, API key, or bearer token in
the release directory.

The release record requires approvals from:

- The security reviewer.
- The operations/recovery reviewer.
- The release operator.

These are accountable attestations stored in the record. Cryptographic or
multisig signatures, if required by governance, should sign the resulting
acceptance digest using the organization's approved signing system; this project
does not implement custom signature cryptography.

## Run The Gate

```bash
cd offchain
npm run check:meme-v2-release -- \
  --record ../.release/release-record.json \
  --output ../.release/acceptance-report.json
```

Add `--json` for full machine-readable output. A passing result prints:

```text
Result: PASS
Acceptance digest: <sha256>
```

The digest binds:

- Release ID, Git commit, Chain ID, Package and Controller addresses.
- Frozen Move source bundle hash and restricted canary config hash.
- Byte-level SHA-256 of all eight evidence artifacts.
- Canary run provenance linking its audit manifest, attestation, and findings
  bytes to the generated Devnet evidence.
- The independently signed findings register, derived open counts, and all
  three human approvals.

Changing any bound artifact changes the digest. Missing files, placeholders,
dirty or release-ineligible audit manifests, unsigned audit reports, a missing
or mismatched threat model signature, address or hash drift, incomplete
scenarios, duplicate/invalid transaction hashes, open findings, creation left
open, or insufficient Gas headroom blocks the release.

## Evidence Contracts

The templates in `docs/templates/` are executable contracts for the checker:

- Audit findings require stable IDs and independently retested fix evidence;
  open P0/P1/confirmed P2 findings block acceptance.
- Canary evidence requires 11 behavioral checks and 16 verified transactions.
- The operator run record must use schema v2 generated by
  `prepare:meme-v2-canary-run`; hand-edited identity bindings are rejected
  before Devnet evidence RPC access.
- Recovery evidence requires 11 recovery checks and 7 control transactions.
- Gas evidence requires six scenarios with valid transaction hashes and integer
  gas values.
- The canary deployment must use one Package address for CLOB and Meme, declare
  `devnet-canary-v1`, bind the exact config hash, and end with creation disabled.

`MV2-908` remains open until the gate passes on reviewed Devnet artifacts and
the acceptance digest is signed according to project governance.
