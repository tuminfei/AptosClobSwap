import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meme_projection_state (
  processor_name TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  module_address TEXT NOT NULL,
  deployment_version TEXT NOT NULL,
  ledger_version TEXT NOT NULL,
  next_version TEXT,
  last_contract_version TEXT NOT NULL,
  has_synced INTEGER NOT NULL CHECK (has_synced IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS meme_projection_launches (
  processor_name TEXT NOT NULL,
  launch_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (processor_name, launch_id),
  FOREIGN KEY (processor_name)
    REFERENCES meme_projection_state(processor_name)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS meme_projection_trades (
  processor_name TEXT NOT NULL,
  launch_id TEXT NOT NULL,
  transaction_version TEXT NOT NULL,
  event_index INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (processor_name, transaction_version, event_index),
  FOREIGN KEY (processor_name)
    REFERENCES meme_projection_state(processor_name)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS meme_projection_trades_launch_idx
  ON meme_projection_trades (
    processor_name,
    launch_id,
    length(transaction_version) DESC,
    transaction_version DESC,
    event_index DESC
  );

CREATE TABLE IF NOT EXISTS meme_projection_events (
  processor_name TEXT NOT NULL,
  transaction_version TEXT NOT NULL,
  event_index INTEGER NOT NULL,
  PRIMARY KEY (processor_name, transaction_version, event_index),
  FOREIGN KEY (processor_name)
    REFERENCES meme_projection_state(processor_name)
    ON DELETE CASCADE
);
`;

function decimal(value, pathName, { nullable = false } = {}) {
  if (nullable && value == null) return null;
  const text = String(value ?? "");
  if (!/^(0|[1-9][0-9]*)$/.test(text)) {
    throw new Error(`${pathName} must be a decimal integer`);
  }
  return text;
}

function eventParts(value) {
  const match = String(value).match(/^(0|[1-9][0-9]*):([0-9]+)$/);
  if (!match) throw new Error(`invalid processed event key ${String(value)}`);
  return {
    version: match[1],
    eventIndex: eventIndex(match[2], "processed event index"),
  };
}

function eventIndex(value, pathName) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`${pathName} must be a non-negative safe integer`);
  }
  return number;
}

function parseJson(value, pathName) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`invalid persisted JSON in ${pathName}`);
  }
}

export class MemeSqliteStore {
  constructor({
    filename,
    processorName,
    moduleAddress,
    deploymentVersion,
  }) {
    if (typeof filename !== "string" || filename.trim() === "") {
      throw new Error("SQLite filename must be configured");
    }
    if (typeof processorName !== "string" || processorName.trim() === "") {
      throw new Error("SQLite processorName must be configured");
    }
    if (typeof moduleAddress !== "string" || moduleAddress.trim() === "") {
      throw new Error("SQLite moduleAddress must be configured");
    }
    this.filename = filename;
    this.processorName = processorName;
    this.moduleAddress = moduleAddress.toLowerCase();
    this.deploymentVersion = decimal(
      deploymentVersion ?? "0",
      "deploymentVersion",
    );
    if (filename !== ":memory:") {
      mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    }
    this.database = new DatabaseSync(filename);
    this.database.exec("PRAGMA foreign_keys = ON");
    this.database.exec("PRAGMA busy_timeout = 5000");
    if (filename !== ":memory:") {
      this.database.exec("PRAGMA journal_mode = WAL");
      this.database.exec("PRAGMA synchronous = FULL");
    }
    this.database.exec(SCHEMA);
    this.prepareStatements();
  }

  prepareStatements() {
    this.selectState = this.database.prepare(`
      SELECT *
      FROM meme_projection_state
      WHERE processor_name = ?
    `);
    this.selectLaunches = this.database.prepare(`
      SELECT launch_id, payload_json
      FROM meme_projection_launches
      WHERE processor_name = ?
      ORDER BY length(launch_id), launch_id
    `);
    this.selectTrades = this.database.prepare(`
      SELECT launch_id, payload_json
      FROM meme_projection_trades
      WHERE processor_name = ?
      ORDER BY length(transaction_version) DESC, transaction_version DESC, event_index DESC
    `);
    this.selectEvents = this.database.prepare(`
      SELECT transaction_version, event_index
      FROM meme_projection_events
      WHERE processor_name = ?
      ORDER BY length(transaction_version), transaction_version, event_index
    `);
    this.upsertState = this.database.prepare(`
      INSERT INTO meme_projection_state (
        processor_name,
        schema_version,
        module_address,
        deployment_version,
        ledger_version,
        next_version,
        last_contract_version,
        has_synced,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(processor_name) DO UPDATE SET
        schema_version = excluded.schema_version,
        module_address = excluded.module_address,
        deployment_version = excluded.deployment_version,
        ledger_version = excluded.ledger_version,
        next_version = excluded.next_version,
        last_contract_version = excluded.last_contract_version,
        has_synced = excluded.has_synced,
        updated_at = CURRENT_TIMESTAMP
    `);
    this.deleteLaunches = this.database.prepare(
      "DELETE FROM meme_projection_launches WHERE processor_name = ?",
    );
    this.deleteTrades = this.database.prepare(
      "DELETE FROM meme_projection_trades WHERE processor_name = ?",
    );
    this.deleteEvents = this.database.prepare(
      "DELETE FROM meme_projection_events WHERE processor_name = ?",
    );
    this.insertLaunch = this.database.prepare(`
      INSERT INTO meme_projection_launches (
        processor_name,
        launch_id,
        payload_json
      ) VALUES (?, ?, ?)
    `);
    this.insertTrade = this.database.prepare(`
      INSERT INTO meme_projection_trades (
        processor_name,
        launch_id,
        transaction_version,
        event_index,
        payload_json
      ) VALUES (?, ?, ?, ?, ?)
    `);
    this.insertEvent = this.database.prepare(`
      INSERT INTO meme_projection_events (
        processor_name,
        transaction_version,
        event_index
      ) VALUES (?, ?, ?)
    `);
    this.countLaunches = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM meme_projection_launches
      WHERE processor_name = ?
    `);
    this.countTrades = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM meme_projection_trades
      WHERE processor_name = ?
    `);
    this.countEvents = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM meme_projection_events
      WHERE processor_name = ?
    `);
  }

  load() {
    const state = this.selectState.get(this.processorName);
    if (!state) return null;
    if (state.schema_version !== SCHEMA_VERSION) {
      throw new Error(
        `unsupported Meme SQLite schema ${state.schema_version}; expected ${SCHEMA_VERSION}`,
      );
    }
    if (state.module_address !== this.moduleAddress) {
      throw new Error(
        `Meme SQLite module mismatch: ${state.module_address} != ${this.moduleAddress}`,
      );
    }
    if (state.deployment_version !== this.deploymentVersion) {
      throw new Error(
        `Meme SQLite deployment mismatch: ${state.deployment_version} != ${this.deploymentVersion}`,
      );
    }

    const launches = this.selectLaunches.all(this.processorName)
      .map(({ launch_id: launchId, payload_json: payload }) => [
        launchId,
        parseJson(payload, `launch ${launchId}`),
      ]);
    const tradesByLaunch = new Map();
    for (const { launch_id: launchId, payload_json: payload } of
      this.selectTrades.all(this.processorName)) {
      if (!tradesByLaunch.has(launchId)) tradesByLaunch.set(launchId, []);
      tradesByLaunch.get(launchId).push(
        parseJson(payload, `trade ${launchId}`),
      );
    }
    for (const [launchId] of launches) {
      if (!tradesByLaunch.has(launchId)) tradesByLaunch.set(launchId, []);
    }
    const processedEvents = this.selectEvents.all(this.processorName)
      .map(({ transaction_version: version, event_index: eventIndex }) =>
        `${version}:${eventIndex}`);
    return {
      ledgerVersion: state.ledger_version,
      nextVersion: state.next_version,
      lastContractVersion: state.last_contract_version,
      hasSynced: state.has_synced === 1,
      launches,
      tradesByLaunch: [...tradesByLaunch.entries()],
      processedEvents,
    };
  }

  save(snapshot) {
    const ledgerVersion = decimal(snapshot.ledgerVersion, "ledgerVersion");
    const nextVersion = decimal(snapshot.nextVersion, "nextVersion", {
      nullable: true,
    });
    const lastContractVersion = decimal(
      snapshot.lastContractVersion,
      "lastContractVersion",
    );
    const launches = Array.isArray(snapshot.launches) ? snapshot.launches : [];
    const tradesByLaunch = Array.isArray(snapshot.tradesByLaunch)
      ? snapshot.tradesByLaunch
      : [];
    const processedEvents = Array.isArray(snapshot.processedEvents)
      ? snapshot.processedEvents
      : [];

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.upsertState.run(
        this.processorName,
        SCHEMA_VERSION,
        this.moduleAddress,
        this.deploymentVersion,
        ledgerVersion,
        nextVersion,
        lastContractVersion,
        snapshot.hasSynced ? 1 : 0,
      );
      this.deleteLaunches.run(this.processorName);
      this.deleteTrades.run(this.processorName);
      this.deleteEvents.run(this.processorName);
      for (const [launchId, launch] of launches) {
        this.insertLaunch.run(
          this.processorName,
          decimal(launchId, "launchId"),
          JSON.stringify(launch),
        );
      }
      for (const [launchId, trades] of tradesByLaunch) {
        const id = decimal(launchId, "trade launchId");
        for (const trade of trades) {
          this.insertTrade.run(
            this.processorName,
            id,
            decimal(trade.version, "trade.version"),
            eventIndex(trade.eventIndex, "trade.eventIndex"),
            JSON.stringify(trade),
          );
        }
      }
      for (const eventKey of processedEvents) {
        const event = eventParts(eventKey);
        this.insertEvent.run(
          this.processorName,
          event.version,
          event.eventIndex,
        );
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  status() {
    const state = this.selectState.get(this.processorName);
    const journal = this.database.prepare("PRAGMA journal_mode").get();
    return {
      state: state ? "ready" : "empty",
      processorName: this.processorName,
      schemaVersion: state?.schema_version ?? SCHEMA_VERSION,
      moduleAddress: this.moduleAddress,
      deploymentVersion: this.deploymentVersion,
      ledgerVersion: state?.ledger_version ?? null,
      nextVersion: state?.next_version ?? null,
      lastContractVersion: state?.last_contract_version ?? null,
      hasSynced: state?.has_synced === 1,
      journalMode: journal.journal_mode,
      counts: {
        launches: Number(this.countLaunches.get(this.processorName).count),
        trades: Number(this.countTrades.get(this.processorName).count),
        events: Number(this.countEvents.get(this.processorName).count),
      },
    };
  }

  close() {
    this.database.close();
  }
}
