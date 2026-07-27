#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectProjectionDatabase } from "../src/projection-sqlite-inspector.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));

function valueAfter(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function help() {
  console.log(`Inspect the lightweight CLOB and Meme SQLite projections.

Usage:
  node scripts/inspect-projection-sqlite.js [options]

Options:
  --file <path>  SQLite file (default: PROJECTION_SQLITE_PATH or .devnet/projections.sqlite)
  --json         Print the complete machine-readable report
  --help         Show this help`);
}

function printProcessor(label, processors) {
  if (processors.length === 0) {
    console.log(`${label}: no checkpoint`);
    return;
  }
  for (const processor of processors) {
    console.log(
      `${label}: ledger=${processor.ledgerVersion} next=${processor.nextVersion ?? "-"} synced=${processor.hasSynced}`,
    );
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const filename = valueAfter(argv, "--file")
    ?? process.env.PROJECTION_SQLITE_PATH
    ?? process.env.MEME_SQLITE_PATH
    ?? path.join(projectDir, ".devnet/projections.sqlite");
  const report = inspectProjectionDatabase(filename);
  if (argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`Projection database: ${report.file}`);
  console.log(`Integrity: ${report.integrity}`);
  console.log(`Journal mode: ${report.journalMode}`);
  console.log(`Size: ${report.sizeBytes} bytes (WAL ${report.walBytes} bytes)`);
  console.log(
    `Pages: ${report.storage.pageCount} total, ${report.storage.freePages} free (${report.storage.reclaimableBytes} reclaimable bytes)`,
  );
  printProcessor("CLOB", report.processors.clob);
  printProcessor("Meme", report.processors.meme);
  console.log(`Rows: ${JSON.stringify(report.counts)}`);
}

try {
  main();
} catch (error) {
  console.error(`Projection SQLite inspection failed: ${error.message}`);
  process.exitCode = 1;
}
