#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  backupProjectionDatabase,
  defaultProjectionBackupFile,
} from "../src/projection-sqlite-operations.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));

function valueAfter(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function defaultSource() {
  return process.env.PROJECTION_SQLITE_PATH
    ?? process.env.MEME_SQLITE_PATH
    ?? path.join(projectDir, ".devnet/projections.sqlite");
}

function help() {
  console.log(`Create and verify an online backup of the projection database.

Usage:
  node scripts/backup-projection-sqlite.js [options]

Options:
  --file <path>    Source SQLite file (default: PROJECTION_SQLITE_PATH or .devnet/projections.sqlite)
  --output <path>  Backup file (default: timestamped file under source/backups)
  --force          Replace an existing output file
  --json           Print the complete machine-readable report
  --help           Show this help

The backend may remain online while this command runs.`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const sourceFilename = valueAfter(argv, "--file") ?? defaultSource();
  const destinationFilename = valueAfter(argv, "--output")
    ?? defaultProjectionBackupFile(sourceFilename);
  const result = await backupProjectionDatabase({
    sourceFilename,
    destinationFilename,
    overwrite: argv.includes("--force"),
  });
  if (argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Projection backup: ${result.destination}`);
  console.log(`Source: ${result.source}`);
  console.log(`Copied pages: ${result.pages}`);
  console.log(`Integrity: ${result.report.integrity}`);
  console.log(`Rows: ${JSON.stringify(result.report.counts)}`);
}

try {
  await main();
} catch (error) {
  console.error(`Projection SQLite backup failed: ${error.message}`);
  process.exitCode = 1;
}
