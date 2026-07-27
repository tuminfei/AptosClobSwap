#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { restoreProjectionDatabase } from "../src/projection-sqlite-operations.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));

function valueAfter(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function defaultTarget() {
  return process.env.PROJECTION_SQLITE_PATH
    ?? process.env.MEME_SQLITE_PATH
    ?? path.join(projectDir, ".devnet/projections.sqlite");
}

function help() {
  console.log(`Verify and restore a projection database backup.

Usage:
  node scripts/restore-projection-sqlite.js --backup <path> --confirm-stopped [options]

Options:
  --backup <path>    Verified backup to restore (required)
  --file <path>      Target SQLite file (default: PROJECTION_SQLITE_PATH or .devnet/projections.sqlite)
  --rollback <path>  Archive path for the replaced database
  --confirm-stopped  Confirm that the backend using this database is stopped
  --json             Print the complete machine-readable report
  --help             Show this help

The current database and its WAL/SHM files are archived before replacement.`);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const backupFilename = valueAfter(argv, "--backup");
  if (!backupFilename) throw new Error("--backup is required");
  const result = restoreProjectionDatabase({
    backupFilename,
    targetFilename: valueAfter(argv, "--file") ?? defaultTarget(),
    rollbackFilename: valueAfter(argv, "--rollback") ?? undefined,
    confirmedStopped: argv.includes("--confirm-stopped"),
  });
  if (argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Projection database restored: ${result.target}`);
  console.log(`Backup: ${result.source}`);
  console.log(`Rollback archive: ${result.rollback ?? "none (new target)"}`);
  console.log(`Integrity: ${result.report.integrity}`);
  console.log(`Rows: ${JSON.stringify(result.report.counts)}`);
}

try {
  main();
} catch (error) {
  console.error(`Projection SQLite restore failed: ${error.message}`);
  process.exitCode = 1;
}
