import { BotChain } from "./chain.js";
import { ClobBot } from "./clob-bot.js";
import { loadBotConfig } from "./config.js";
import { MemeBot } from "./meme-bot.js";
import { createJsonLogger, createShutdownController } from "./runtime.js";

const config = loadBotConfig();
const log = createJsonLogger("trading-bot");
const shutdown = createShutdownController(log);
const chain = new BotChain(config, log);
const context = { chain, log, shutdown };
const workers = [];

if (config.clobEnabled) workers.push(new ClobBot(config, context));
if (config.meme.enabled) workers.push(new MemeBot(config, context));

async function main() {
  for (const worker of workers) await worker.preflight();
  log("bot_started", {
    workers: [
      config.clobEnabled ? "clob" : null,
      config.meme.enabled ? "meme" : null,
    ].filter(Boolean),
  });

  const tasks = workers.map((worker) => worker.run().catch((error) => {
    shutdown.requestStop("worker_failed");
    throw error;
  }));
  const results = await Promise.allSettled(tasks);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  log("bot_stopped");
}

main()
  .catch((error) => {
    log("bot_failed", { reason: error.message });
    process.exitCode = 1;
  })
  .finally(() => shutdown.dispose());
