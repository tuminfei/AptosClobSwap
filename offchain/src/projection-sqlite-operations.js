import {
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { inspectProjectionDatabase } from "./projection-sqlite-inspector.js";

function resolvedFile(filename, label) {
  if (typeof filename !== "string" || filename.trim() === "") {
    throw new Error(`${label} must be configured`);
  }
  return path.resolve(filename);
}

function assertDifferentFiles(source, destination) {
  if (source === destination) {
    throw new Error("source and destination SQLite files must be different");
  }
}

function timestamp(value = new Date()) {
  return value.toISOString().replaceAll("-", "").replaceAll(":", "")
    .replace(/\.\d{3}Z$/, "Z");
}

function temporaryFile(destination) {
  return path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.tmp-${process.pid}-${Date.now()}`,
  );
}

function assertHealthy(filename, label) {
  const report = inspectProjectionDatabase(filename);
  if (report.integrity !== "ok") {
    throw new Error(
      `${label} failed SQLite quick_check: ${JSON.stringify(report.integrity)}`,
    );
  }
  return report;
}

function moveIfPresent(source, destination) {
  if (!existsSync(source)) return false;
  renameSync(source, destination);
  return true;
}

function restoreMovedFiles(movedFiles) {
  for (const [original, archived] of [...movedFiles].reverse()) {
    if (existsSync(archived) && !existsSync(original)) {
      renameSync(archived, original);
    }
  }
}

export function defaultProjectionBackupFile(
  sourceFilename,
  { now = new Date() } = {},
) {
  const source = resolvedFile(sourceFilename, "source SQLite file");
  const extension = path.extname(source);
  const basename = path.basename(source, extension);
  return path.join(
    path.dirname(source),
    "backups",
    `${basename}-${timestamp(now)}${extension || ".sqlite"}`,
  );
}

export async function backupProjectionDatabase({
  sourceFilename,
  destinationFilename,
  overwrite = false,
}) {
  const source = resolvedFile(sourceFilename, "source SQLite file");
  const destination = resolvedFile(
    destinationFilename,
    "destination SQLite file",
  );
  assertDifferentFiles(source, destination);
  if (!existsSync(source)) {
    throw new Error(`source SQLite file does not exist: ${source}`);
  }
  if (existsSync(destination) && !overwrite) {
    throw new Error(`backup destination already exists: ${destination}`);
  }

  mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = temporaryFile(destination);
  rmSync(temporary, { force: true });
  let sourceDatabase;
  try {
    sourceDatabase = new DatabaseSync(source, { readOnly: true });
    const pages = await backup(sourceDatabase, temporary);
    sourceDatabase.close();
    sourceDatabase = null;
    const report = assertHealthy(temporary, "backup");
    if (existsSync(destination)) rmSync(destination);
    renameSync(temporary, destination);
    return {
      source,
      destination,
      pages,
      report: {
        ...report,
        file: destination,
      },
    };
  } catch (error) {
    sourceDatabase?.close();
    rmSync(temporary, { force: true });
    throw error;
  }
}

export async function compactProjectionDatabase({
  filename,
  backupFilename,
  confirmedStopped = false,
}) {
  if (!confirmedStopped) {
    throw new Error(
      "compaction requires confirmedStopped=true (--confirm-stopped); stop the backend before compacting",
    );
  }
  const source = resolvedFile(filename, "SQLite file");
  if (!existsSync(source)) {
    throw new Error(`SQLite file does not exist: ${source}`);
  }
  const destination = resolvedFile(
    backupFilename ?? defaultProjectionBackupFile(source),
    "backup SQLite file",
  );
  const before = assertHealthy(source, "database");
  const backupResult = await backupProjectionDatabase({
    sourceFilename: source,
    destinationFilename: destination,
  });

  let database;
  try {
    database = new DatabaseSync(source);
    database.exec("PRAGMA busy_timeout = 5000");
    const checkpoint = database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (Number(checkpoint.busy) !== 0) {
      throw new Error("WAL checkpoint remained busy; verify the backend is stopped");
    }
    database.exec("VACUUM");
    database.exec("PRAGMA optimize");
    database.close();
    database = null;
    return {
      file: source,
      backup: backupResult.destination,
      checkpoint,
      before,
      after: assertHealthy(source, "compacted database"),
    };
  } catch (error) {
    database?.close();
    throw error;
  }
}

export function restoreProjectionDatabase({
  backupFilename,
  targetFilename,
  confirmedStopped = false,
  rollbackFilename,
  now = new Date(),
}) {
  if (!confirmedStopped) {
    throw new Error(
      "restore requires confirmedStopped=true (--confirm-stopped); stop the backend before restoring",
    );
  }
  const source = resolvedFile(backupFilename, "backup SQLite file");
  const target = resolvedFile(targetFilename, "target SQLite file");
  assertDifferentFiles(source, target);
  if (!existsSync(source)) {
    throw new Error(`backup SQLite file does not exist: ${source}`);
  }
  const sourceReport = assertHealthy(source, "backup");

  const rollback = resolvedFile(
    rollbackFilename ?? `${target}.before-restore-${timestamp(now)}`,
    "rollback SQLite file",
  );
  assertDifferentFiles(source, rollback);
  assertDifferentFiles(target, rollback);
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(`${rollback}${suffix}`)) {
      throw new Error(`rollback destination already exists: ${rollback}${suffix}`);
    }
  }

  mkdirSync(path.dirname(target), { recursive: true });
  mkdirSync(path.dirname(rollback), { recursive: true });
  const temporary = temporaryFile(target);
  rmSync(temporary, { force: true });
  try {
    copyFileSync(source, temporary);
    assertHealthy(temporary, "staged restore");
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }

  const movedFiles = [];
  let installedRestore = false;
  try {
    for (const suffix of ["", "-wal", "-shm"]) {
      const original = `${target}${suffix}`;
      const archived = `${rollback}${suffix}`;
      if (moveIfPresent(original, archived)) {
        movedFiles.push([original, archived]);
      }
    }
    renameSync(temporary, target);
    installedRestore = true;
    const report = assertHealthy(target, "restored database");
    return {
      source,
      target,
      rollback: movedFiles.length > 0 ? rollback : null,
      sourceReport,
      report,
    };
  } catch (error) {
    rmSync(temporary, { force: true });
    if (installedRestore) {
      rmSync(target, { force: true });
      rmSync(`${target}-wal`, { force: true });
      rmSync(`${target}-shm`, { force: true });
    }
    restoreMovedFiles(movedFiles);
    throw error;
  }
}
