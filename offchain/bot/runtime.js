import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export function createJsonLogger(service = "bot") {
  return (event, details = {}) => {
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      service,
      event,
      ...details,
    }));
  };
}

export function createShutdownController(log) {
  let stopping = false;
  const handlers = new Map();

  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => {
      if (stopping) return;
      stopping = true;
      log("shutdown_requested", { signal });
    };
    handlers.set(signal, handler);
    process.once(signal, handler);
  }

  return {
    isStopping: () => stopping,
    requestStop(reason = "worker_requested") {
      if (stopping) return;
      stopping = true;
      log("shutdown_requested", { reason });
    },
    dispose() {
      for (const [signal, handler] of handlers) {
        process.removeListener(signal, handler);
      }
    },
  };
}

export function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function runPeriodicWorker({
  intervalMs,
  maxCycles,
  isStopping,
  runCycle,
}) {
  let cycle = 1;
  while (!isStopping() && (maxCycles === 0 || cycle <= maxCycles)) {
    const startedAt = Date.now();
    const result = await runCycle(cycle);
    if (result?.stop) break;
    cycle += 1;
    if (!isStopping() && (maxCycles === 0 || cycle <= maxCycles)) {
      await sleep(Math.max(0, intervalMs - (Date.now() - startedAt)));
    }
  }
}

export class JsonStateStore {
  constructor(file, identity, { enabled = true } = {}) {
    this.file = file;
    this.identity = identity;
    this.enabled = enabled;
  }

  async load(fallback) {
    if (!this.enabled) return structuredClone(fallback);
    try {
      const state = JSON.parse(await readFile(this.file, "utf8"));
      for (const [key, value] of Object.entries(this.identity)) {
        if (state[key] !== value) return structuredClone(fallback);
      }
      return { ...structuredClone(fallback), ...state };
    } catch (error) {
      if (error.code === "ENOENT") return structuredClone(fallback);
      throw error;
    }
  }

  async save(state) {
    if (!this.enabled) return;
    await mkdir(path.dirname(path.resolve(this.file)), { recursive: true });
    const temporary = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    const contents = `${JSON.stringify({
      ...this.identity,
      ...state,
    }, null, 2)}\n`;
    await writeFile(temporary, contents, { mode: 0o600 });
    await rename(temporary, this.file);
  }
}
