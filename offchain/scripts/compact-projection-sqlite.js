#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compactProjectionDatabase } from "../src/projection-sqlite-operations.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));

function valueAfter(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function defaultFile() {
  return process.env.PROJECTION_SQLITE_PATH
    ?? process.env.MEME_SQLITE_PATH
    ?? path.join(projectDir, ".devnet/projections.sqlite");
}

function help() {
  console.log(`Back up, checkpoint, and compact the projection database.

Usage:
  node scripts/compact-projection-sqlite.js --confirm-stopped [options]

Options:
  --file <path>      SQLite file (default: PROJECTION_SQLITE_PATH or .devnet/projections.sqlite)
  --backup <path>    Pre-compaction backup (default: timestamped file under source/backups)
  --confirm-stopped  Confirm that the backend using this database is stopped
  --json             Print the complete machine-readable report
  --help             Show this help

The command creates and verifies a backup before WAL checkpoint, VACUUM, and
PRAGMA optimize. Run it only during a maintenance window.`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const result = await compactProjectionDatabase({
    filename: valueAfter(argv, "--file") ?? defaultFile(),
    backupFilename: valueAfter(argv, "--backup") ?? undefined,
    confirmedStopped: argv.includes("--confirm-stopped"),
  });
  if (argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Projection database compacted: ${result.file}`);
  console.log(`Pre-compaction backup: ${result.backup}`);
  console.log(
    `Size: ${result.before.sizeBytes} -> ${result.after.sizeBytes} bytes`,
  );
  console.log(
    `Reclaimable: ${result.before.storage.reclaimableBytes} -> ${result.after.storage.reclaimableBytes} bytes`,
  );
  console.log(`Integrity: ${result.after.integrity}`);
}

try {
  await main();
} catch (error) {
  console.error(`Projection SQLite compaction failed: ${error.message}`);
  process.exitCode = 1;
}
