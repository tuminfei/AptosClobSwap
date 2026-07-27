import { statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function optionalSize(filename) {
  try {
    return statSync(filename).size;
  } catch (error) {
    if (error?.code === "ENOENT") return 0;
    throw error;
  }
}

function tableExists(database, tableName) {
  return database.prepare(`
    SELECT 1 AS present
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(tableName)?.present === 1;
}

function countRows(database, tableName) {
  if (!tableExists(database, tableName)) return 0;
  return Number(database.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get().count);
}

function projectionStates(database, tableName) {
  if (!tableExists(database, tableName)) return [];
  return database.prepare(`
    SELECT
      processor_name,
      schema_version,
      module_address,
      deployment_version,
      ledger_version,
      next_version,
      last_contract_version,
      has_synced,
      updated_at
    FROM ${tableName}
    ORDER BY processor_name
  `).all().map((row) => ({
    processorName: row.processor_name,
    schemaVersion: row.schema_version,
    moduleAddress: row.module_address,
    deploymentVersion: row.deployment_version,
    ledgerVersion: row.ledger_version,
    nextVersion: row.next_version,
    lastContractVersion: row.last_contract_version,
    hasSynced: row.has_synced === 1,
    updatedAt: row.updated_at,
  }));
}

export function inspectProjectionDatabase(filename) {
  const resolved = path.resolve(filename);
  const database = new DatabaseSync(resolved, { readOnly: true });
  try {
    const journal = database.prepare("PRAGMA journal_mode").get();
    const pageSize = Number(database.prepare("PRAGMA page_size").get().page_size);
    const pageCount = Number(database.prepare("PRAGMA page_count").get().page_count);
    const freePages = Number(
      database.prepare("PRAGMA freelist_count").get().freelist_count,
    );
    const quickCheckRows = database.prepare("PRAGMA quick_check").all();
    const quickCheck = quickCheckRows.map((row) => row.quick_check);
    return {
      file: resolved,
      sizeBytes: optionalSize(resolved),
      walBytes: optionalSize(`${resolved}-wal`),
      journalMode: journal.journal_mode,
      storage: {
        pageSizeBytes: pageSize,
        pageCount,
        freePages,
        usedBytes: (pageCount - freePages) * pageSize,
        reclaimableBytes: freePages * pageSize,
      },
      integrity: quickCheck.length === 1 && quickCheck[0] === "ok"
        ? "ok"
        : quickCheck,
      processors: {
        clob: projectionStates(database, "clob_projection_state"),
        meme: projectionStates(database, "meme_projection_state"),
      },
      counts: {
        clobMarkets: countRows(database, "clob_projection_markets"),
        clobOrders: countRows(database, "clob_projection_orders"),
        clobTrades: countRows(database, "clob_projection_trades"),
        memeLaunches: countRows(database, "meme_projection_launches"),
        memeTrades: countRows(database, "meme_projection_trades"),
        memeEvents: countRows(database, "meme_projection_events"),
      },
    };
  } finally {
    database.close();
  }
}
