import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clob_projection_state (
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

CREATE TABLE IF NOT EXISTS clob_projection_orders (
  processor_name TEXT NOT NULL,
  market_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (processor_name, market_id, order_id),
  FOREIGN KEY (processor_name)
    REFERENCES clob_projection_state(processor_name)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clob_projection_markets (
  processor_name TEXT NOT NULL,
  market_id TEXT NOT NULL,
  PRIMARY KEY (processor_name, market_id),
  FOREIGN KEY (processor_name)
    REFERENCES clob_projection_state(processor_name)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clob_projection_trades (
  processor_name TEXT NOT NULL,
  market_id TEXT NOT NULL,
  trade_position INTEGER NOT NULL,
  transaction_version TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (processor_name, market_id, trade_position),
  FOREIGN KEY (processor_name)
    REFERENCES clob_projection_state(processor_name)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS clob_projection_trades_version_idx
  ON clob_projection_trades (
    processor_name,
    market_id,
    length(transaction_version) DESC,
    transaction_version DESC,
    trade_position DESC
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

function nonNegativeInteger(value, pathName) {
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

export class ClobSqliteStore {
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
      FROM clob_projection_state
      WHERE processor_name = ?
    `);
    this.selectOrders = this.database.prepare(`
      SELECT market_id, order_id, payload_json
      FROM clob_projection_orders
      WHERE processor_name = ?
      ORDER BY
        length(market_id),
        market_id,
        length(order_id),
        order_id
    `);
    this.selectMarkets = this.database.prepare(`
      SELECT market_id
      FROM clob_projection_markets
      WHERE processor_name = ?
      ORDER BY length(market_id), market_id
    `);
    this.selectTrades = this.database.prepare(`
      SELECT market_id, payload_json
      FROM clob_projection_trades
      WHERE processor_name = ?
      ORDER BY length(market_id), market_id, trade_position
    `);
    this.upsertState = this.database.prepare(`
      INSERT INTO clob_projection_state (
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
    this.deleteOrders = this.database.prepare(
      "DELETE FROM clob_projection_orders WHERE processor_name = ?",
    );
    this.deleteTrades = this.database.prepare(
      "DELETE FROM clob_projection_trades WHERE processor_name = ?",
    );
    this.deleteMarkets = this.database.prepare(
      "DELETE FROM clob_projection_markets WHERE processor_name = ?",
    );
    this.insertMarket = this.database.prepare(`
      INSERT INTO clob_projection_markets (
        processor_name,
        market_id
      ) VALUES (?, ?)
    `);
    this.insertOrder = this.database.prepare(`
      INSERT INTO clob_projection_orders (
        processor_name,
        market_id,
        order_id,
        payload_json
      ) VALUES (?, ?, ?, ?)
    `);
    this.insertTrade = this.database.prepare(`
      INSERT INTO clob_projection_trades (
        processor_name,
        market_id,
        trade_position,
        transaction_version,
        payload_json
      ) VALUES (?, ?, ?, ?, ?)
    `);
    this.countMarkets = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM clob_projection_markets
      WHERE processor_name = ?
    `);
    this.countOrders = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM clob_projection_orders
      WHERE processor_name = ?
    `);
    this.countTrades = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM clob_projection_trades
      WHERE processor_name = ?
    `);
  }

  load() {
    const state = this.selectState.get(this.processorName);
    if (!state) return null;
    if (state.schema_version !== SCHEMA_VERSION) {
      throw new Error(
        `unsupported CLOB SQLite schema ${state.schema_version}; expected ${SCHEMA_VERSION}`,
      );
    }
    if (state.module_address !== this.moduleAddress) {
      throw new Error(
        `CLOB SQLite module mismatch: ${state.module_address} != ${this.moduleAddress}`,
      );
    }
    if (state.deployment_version !== this.deploymentVersion) {
      throw new Error(
        `CLOB SQLite deployment mismatch: ${state.deployment_version} != ${this.deploymentVersion}`,
      );
    }

    const marketIds = this.selectMarkets.all(this.processorName)
      .map(({ market_id: marketId }) => marketId);
    const ordersByMarket = new Map(marketIds.map((marketId) => [marketId, []]));
    for (const row of this.selectOrders.all(this.processorName)) {
      if (!ordersByMarket.has(row.market_id)) {
        ordersByMarket.set(row.market_id, []);
      }
      ordersByMarket.get(row.market_id).push([
        row.order_id,
        parseJson(row.payload_json, `order ${row.market_id}:${row.order_id}`),
      ]);
    }
    const tradesByMarket = new Map(marketIds.map((marketId) => [marketId, []]));
    for (const row of this.selectTrades.all(this.processorName)) {
      if (!tradesByMarket.has(row.market_id)) {
        tradesByMarket.set(row.market_id, []);
      }
      tradesByMarket.get(row.market_id).push(
        parseJson(row.payload_json, `trade ${row.market_id}`),
      );
    }
    return {
      ledgerVersion: state.ledger_version,
      nextVersion: state.next_version,
      lastContractVersion: state.last_contract_version,
      hasSynced: state.has_synced === 1,
      ordersByMarket: [...ordersByMarket.entries()],
      tradesByMarket: [...tradesByMarket.entries()],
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
    const ordersByMarket = Array.isArray(snapshot.ordersByMarket)
      ? snapshot.ordersByMarket
      : [];
    const tradesByMarket = Array.isArray(snapshot.tradesByMarket)
      ? snapshot.tradesByMarket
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
      this.deleteOrders.run(this.processorName);
      this.deleteTrades.run(this.processorName);
      this.deleteMarkets.run(this.processorName);
      const marketIds = new Set([
        ...ordersByMarket.map(([marketId]) => decimal(marketId, "marketId")),
        ...tradesByMarket.map(([marketId]) => decimal(marketId, "marketId")),
      ]);
      for (const marketId of marketIds) {
        this.insertMarket.run(this.processorName, marketId);
      }
      for (const [marketId, orders] of ordersByMarket) {
        const id = decimal(marketId, "order marketId");
        for (const [orderId, order] of orders) {
          this.insertOrder.run(
            this.processorName,
            id,
            decimal(orderId, "orderId"),
            JSON.stringify(order),
          );
        }
      }
      for (const [marketId, trades] of tradesByMarket) {
        const id = decimal(marketId, "trade marketId");
        for (let position = 0; position < trades.length; position += 1) {
          const trade = trades[position];
          this.insertTrade.run(
            this.processorName,
            id,
            nonNegativeInteger(position, "trade position"),
            decimal(trade.version, "trade.version"),
            JSON.stringify(trade),
          );
        }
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
        markets: Number(this.countMarkets.get(this.processorName).count),
        orders: Number(this.countOrders.get(this.processorName).count),
        trades: Number(this.countTrades.get(this.processorName).count),
      },
    };
  }

  close() {
    this.database.close();
  }
}
