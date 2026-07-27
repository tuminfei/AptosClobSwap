# Lightweight SQLite Projections

The current local and Devnet deployment uses a single SQLite file for the
CLOB and Meme event projections and synchronization checkpoints. It
deliberately avoids a PostgreSQL service while the project runs as one backend
replica.

## Why SQLite

- No database container or database account is required.
- Node 24 provides `node:sqlite`, so there is no native npm dependency.
- Each projection and its checkpoint commit in one transaction.
- WAL mode and `synchronous=FULL` are enabled for file-backed databases.
- Aptos `u64` values remain decimal text instead of being narrowed to SQLite's
  signed 64-bit integer range.

This is appropriate for Localnet, Devnet, demos, and a single-process canary.
It is not the final choice for multiple backend replicas, high write volume,
online schema migration, replicas, or production high availability. The
existing `offchain/schema.sql` remains the PostgreSQL scale-out design.

Node currently labels `node:sqlite` as an active-development API, so the
experimental warning in Node 24 logs is expected. Database access is isolated
behind `ClobSqliteStore` and `MemeSqliteStore` to keep a later driver or
PostgreSQL migration scoped.

## Stored Data

The CLOB processor stores:

- processor identity, deployment version, and latest ledger checkpoint;
- discovered market identities, including empty order books;
- current open orders and recent trades for each market.

The Meme processor stores:

- processor identity, schema version, deployment version, and latest ledger
  checkpoint;
- projected Meme launches and their latest state;
- projected curve trades;
- consumed `(transaction_version, event_index)` keys for idempotency.

The chain remains authoritative. A database can be deleted and rebuilt from
the configured deployment version and available Aptos history.

Both projections retain at most 5,000 recent trades per market or Meme launch.
Meme event keys are needed only while a transaction page is being applied.
After the page data and its next checkpoint commit atomically, keys below that
checkpoint are pruned; a restart cannot request those versions again. This
keeps `meme_projection_events` bounded without weakening page-level duplicate
protection. Existing databases shed legacy covered keys on their next sync.

## Health And Inspection

`GET /health` reports whether persistence is enabled and returns the current
CLOB and Meme processor state:

- `idle`: the processor has not been initialized by a read request;
- `empty`: its schema is open but no checkpoint has been committed;
- `ready`: a checkpoint exists, with ledger versions and row counts.

Run a read-only SQLite `quick_check`, inspect both checkpoints, and count rows:

```bash
npm --prefix offchain run inspect:projections
```

Choose another database or emit machine-readable output:

```bash
npm --prefix offchain run inspect:projections -- \
  --file .localnet/projections.sqlite \
  --json
```

The command exits non-zero for a missing, unreadable, or invalid database.
It does not mutate checkpoints or run a WAL checkpoint.

The report includes page count, free pages, estimated used bytes, and
reclaimable bytes. Free pages are reused automatically by future writes;
compaction is useful only when that disk space must be returned to the
filesystem.

## Online Backup

Create a consistent backup while the backend remains online:

```bash
npm --prefix offchain run backup:projections
```

By default, a timestamped snapshot is written under the source database's
`backups/` directory. Choose explicit paths or emit a JSON report for
automation:

```bash
npm --prefix offchain run backup:projections -- \
  --file .devnet/projections.sqlite \
  --output .devnet/backups/projections-before-release.sqlite \
  --json
```

The command uses SQLite's online backup API, copies the committed database and
WAL view into a standalone file, runs `PRAGMA quick_check` on that file, and
only then publishes it at the requested output path. It refuses to overwrite
an existing backup unless `--force` is explicit.

Backups contain only rebuildable off-chain projection data. They do not contain
wallet keys, Bot keys, publisher profiles, or on-chain assets.

## Guarded Restore

Stop the backend before restoring. A live process can retain and write through
an open handle to the replaced database even after the path changes.

For a direct Devnet process:

```bash
# Stop ./scripts/devnet-start.sh first.
npm --prefix offchain run restore:projections -- \
  --backup .devnet/backups/projections-before-release.sqlite \
  --file .devnet/projections.sqlite \
  --confirm-stopped
./scripts/devnet-start.sh
```

Restore validates the backup before touching the target. It archives the
current database and its `-wal`/`-shm` files with a
`.before-restore-<timestamp>` suffix, installs the verified snapshot, and
validates the result again. The rollback archive is reported in command output.
`--confirm-stopped` is mandatory and intentionally non-interactive for CI and
remote operations.

## Offline Compaction

Compaction is optional and should not be scheduled frequently. SQLite reuses
free pages automatically, so run it only after substantial projection churn or
when inspection reports meaningful `reclaimableBytes`.

Stop the backend and run:

```bash
npm --prefix offchain run compact:projections -- \
  --file .devnet/projections.sqlite \
  --confirm-stopped
```

The command refuses to run without `--confirm-stopped`. Before changing the
database it creates and verifies a timestamped online-format backup. It then
runs `wal_checkpoint(TRUNCATE)`, `VACUUM`, `PRAGMA optimize`, and a final
`quick_check`. An explicit backup path can be supplied with `--backup`.

## Runtime Paths

| Runtime | Default path |
|---|---|
| `./scripts/local-dev.sh` | `.localnet/projections.sqlite` |
| `./scripts/devnet-start.sh` | `.devnet/projections.sqlite` |
| Devnet Docker backend | `/app/offchain/state/projections.sqlite` |

Override the direct-run path with:

```bash
PROJECTION_SQLITE_PATH=/absolute/path/projections.sqlite \
  ./scripts/devnet-start.sh
```

`MEME_SQLITE_PATH` remains a compatibility fallback but should not be used for
new deployments. Direct Devnet and Docker startup automatically rename an
existing `meme-projection.sqlite` file when the new default file does not yet
exist.

`local-dev.sh` starts a fresh local ledger and therefore removes the old local
projection before launching the backend. Devnet startup preserves its file and
continues from the committed checkpoint.

## Docker Persistence

Compose mounts the named `projection_state` volume into the private backend:

```bash
docker compose -f compose.devnet.yaml ps
docker volume inspect aptos-clob-swap-devnet_projection_state
```

Rebuilding or recreating the backend container does not remove this volume.
`./scripts/devnet-docker-stop.sh --volumes` does remove it, so use that option
only when a projection rebuild is intended.

Create an online backup inside the named volume and copy it to the host:

```bash
mkdir -p .devnet/backups
backup_name="projections-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
docker compose -f compose.devnet.yaml exec backend \
  npm run backup:projections -- \
  --output "/app/offchain/state/backups/$backup_name"
docker compose -f compose.devnet.yaml cp \
  "backend:/app/offchain/state/backups/$backup_name" \
  ".devnet/backups/$backup_name"
```

To restore a host backup into the Compose volume:

```bash
backup_name="projections-20260727T080910Z.sqlite"
docker compose -f compose.devnet.yaml cp \
  ".devnet/backups/$backup_name" \
  "backend:/app/offchain/state/restore.sqlite"
docker compose -f compose.devnet.yaml stop frontend backend
docker compose -f compose.devnet.yaml run --rm --no-deps \
  --entrypoint node backend \
  scripts/restore-projection-sqlite.js \
  --backup /app/offchain/state/restore.sqlite \
  --file /app/offchain/state/projections.sqlite \
  --confirm-stopped
docker compose -f compose.devnet.yaml start backend frontend
```

To compact the database in the named volume:

```bash
docker compose -f compose.devnet.yaml stop frontend backend
docker compose -f compose.devnet.yaml run --rm --no-deps \
  --entrypoint node backend \
  scripts/compact-projection-sqlite.js \
  --file /app/offchain/state/projections.sqlite \
  --backup /app/offchain/state/backups/projections-before-compact.sqlite \
  --confirm-stopped
docker compose -f compose.devnet.yaml start backend frontend
```

Copy the generated backup to the host with `docker compose cp` if it must be
retained outside the Docker volume.

## Network Reset And Rebuild

The backend fails closed when the live ledger is older than its persisted
checkpoint. This normally indicates a Localnet or Devnet reset. Do not reuse
that projection against the new chain.

For a direct Devnet process:

```bash
rm -f .devnet/projections.sqlite{,-wal,-shm}
./scripts/devnet-start.sh
```

For Docker:

```bash
docker compose -f compose.devnet.yaml down
docker volume rm aptos-clob-swap-devnet_projection_state
./scripts/devnet-docker-start.sh
```

These commands delete only the rebuildable read model. They do not submit a
transaction or modify on-chain state.
