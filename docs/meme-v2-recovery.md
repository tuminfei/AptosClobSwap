# Meme Launch V2 Containment And Recovery

Status: **automation ready, Devnet drill not yet executed**.

The recovery design separates publisher-key operations from backend projection
rebuilds. The chain recovery script has no Docker access. The projection script
has no Aptos profile or publisher private key.

## Read-Only Status

Inspect the global creation switch, Adapter authorization, and selected
Launch/Market states:

```bash
./scripts/meme-v2-recovery.sh \
  --deployment ./.devnet/deployment.json \
  --action status \
  --launch-id <launch-id> \
  --market-id <market-id>
```

`status` is the default and cannot be combined with `--apply`.

## Containment

Containment executes in this order:

1. Close global Meme creation.
2. Revoke the Controller from the CLOB Adapter.
3. Emergency-pause selected curve-active launches.
4. Pause selected CLOB markets.

The script preflights every selected Launch before the first transaction. A
graduated, cancelled, or otherwise non-pausable Launch blocks the operation
before any state change.

First inspect the dry run. Then use the exact package address printed by it:

```bash
./scripts/meme-v2-recovery.sh \
  --deployment ./.devnet/deployment.json \
  --action contain \
  --launch-id <launch-id> \
  --market-id <market-id>

./scripts/meme-v2-recovery.sh \
  --deployment ./.devnet/deployment.json \
  --action contain \
  --launch-id <launch-id> \
  --market-id <market-id> \
  --apply \
  --confirm 'contain:<module-address>' \
  --evidence ./.devnet/meme-v2-containment.json
```

Containment does not freeze user funds: CLOB cancellation and Vault withdrawal
remain available, while an emergency-paused curve blocks both buy and sell until
the administrator restores its exact former state.

## Recovery

Recovery keeps creation closed, then restores Adapter authorization, selected
Launch states, and selected markets. Reopening creation is a separate final
choice:

```bash
./scripts/meme-v2-recovery.sh \
  --deployment ./.devnet/deployment.json \
  --action recover \
  --launch-id <launch-id> \
  --market-id <market-id> \
  --apply \
  --confirm 'recover:<module-address>' \
  --evidence ./.devnet/meme-v2-recovery.json
```

Add `--enable-creation` only after post-recovery reconciliation and approval.
The script closes an unexpectedly open creation switch before recovering other
components and reopens it last.

## Projection Rebuild

The current backend persists bounded CLOB and Meme projections with independent
SQLite checkpoints. A normal backend restart resumes from the next committed
version. Deleting the volume or detecting an older live ledger triggers a
chain-history rebuild; this remains a single-replica read model rather than a
production high-availability indexer.

Inspect SQLite integrity before a recovery decision:

```bash
npm --prefix offchain run inspect:projections -- \
  --file .devnet/projections.sqlite \
  --json
```

Create a verified snapshot before containment or rebuild work:

```bash
npm --prefix offchain run backup:projections -- \
  --file .devnet/projections.sqlite \
  --output .devnet/backups/projections-before-recovery.sqlite
```

The backup can run online. Restoring it requires a stopped backend and explicit
`--confirm-stopped`; the prior database and WAL/SHM files are retained as a
rollback archive. See `sqlite-projections.md`.

Covered Meme idempotency keys are pruned after each atomic projection
checkpoint. If a long-lived legacy database reports many free pages after
rebuild or recovery, the guarded `compact:projections` command creates a backup
before reclaiming them.

Read-only reconciliation:

```bash
./scripts/meme-v2-rebuild-index.sh \
  --deployment ./.devnet/deployment.json \
  --app-url http://127.0.0.1:3300 \
  --expect-contained
```

Restart only the backend, wait for readiness, compare chain/application counts,
and enforce CLOB/Meme projection ledger lag:

```bash
./scripts/meme-v2-rebuild-index.sh \
  --deployment ./.devnet/deployment.json \
  --app-url http://127.0.0.1:3300 \
  --expect-contained \
  --restart-backend \
  --confirm restart-backend \
  --evidence ./.devnet/meme-v2-index-rebuild.json
```

The pre-restart report may be stale; that is a valid reason to rebuild. The
post-restart report must pass or the command fails. The evidence contains both
reports, chain ledger, projection ledgers, launch/market counts, creation state,
and Adapter state.

## Drill Acceptance

The Devnet recovery drill must retain:

- Containment and recovery transaction hashes.
- Before/after state for every selected Launch and Market.
- Evidence that global creation closed before Adapter revocation.
- Evidence that cancellation and Vault withdrawal remained available.
- Backend restart and projection reconciliation JSON.
- A failed unauthorized graduation while Adapter authorization was revoked.
- A successful retry after authorization recovery.
- Operator, reviewer, source bundle hash, canary config hash, and timestamps.

`MV2-907` stays open until the complete drill is executed on Devnet and reviewed.

The latest Localnet rehearsal evidence is recorded in
`docs/evidence/meme-v2-recovery-localnet.json`. It covers creation shutdown,
Adapter revocation, market pause, cold CLOB projection reconstruction, and Bot
recovery.

Run the dedicated Launch state-machine drill against an already-running,
fresh Localnet:

```bash
./scripts/test-local-meme-recovery.sh \
  --deployment ./.localnet/deployment.json \
  --evidence ./.localnet/meme-v2-launch-recovery.json
```

It creates a real Meme, verifies emergency pause restores `1 -> 6 -> 1`,
crosses the graduation threshold, proves graduation rolls back with Adapter
abort `0x2` while authorization is revoked, then restores authorization,
graduates permissionlessly, and reopens creation last. Its failure trap attempts
to restore Launch state, Adapter authorization, and global creation.

Localnet evidence validates the automation and contract path, but does not close
`MV2-907`; transaction hashes are ephemeral and the reviewed drill must still
run on Devnet.
