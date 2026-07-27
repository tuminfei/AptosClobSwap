import { readFile } from "node:fs/promises";
import {
  fetchMemeV2RecoveryReport,
  formatMemeV2RecoveryReport,
} from "../src/meme-v2-recovery-report.js";

function parseBoolean(value, name) {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be true or false`);
}

function take(argv, index, name) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--deployment") {
      options.deploymentPath = take(argv, index, arg);
      index += 1;
    } else if (arg === "--app-url") {
      options.appBaseUrl = take(argv, index, arg);
      index += 1;
    } else if (arg === "--max-ledger-lag") {
      options.maxLedgerLag = take(argv, index, arg);
      index += 1;
    } else if (arg === "--expect-creation") {
      options.expectedCreationEnabled = parseBoolean(
        take(argv, index, arg),
        arg,
      );
      index += 1;
    } else if (arg === "--expect-adapter") {
      options.expectedAdapterAuthorized = parseBoolean(
        take(argv, index, arg),
        arg,
      );
      index += 1;
    } else if (arg === "--api-key-file") {
      options.apiKeyPath = take(argv, index, arg);
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function help() {
  console.log(`Usage: node scripts/check-meme-v2-recovery.js [options]

Required:
  --deployment <path>       Deployment JSON
  --app-url <url>           Running frontend/backend origin

Optional:
  --expect-creation <bool>  Require the global creation switch state
  --expect-adapter <bool>   Require Controller Adapter authorization
  --max-ledger-lag <u64>    Maximum CLOB/Meme projection lag (default 100000)
  --api-key-file <path>     Aptos REST Bearer key file
  --json                    Print machine-readable JSON`);
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  if (!options.deploymentPath) throw new Error("--deployment is required");
  if (!options.appBaseUrl) throw new Error("--app-url is required");
  if (
    options.maxLedgerLag != null
    && !/^(0|[1-9][0-9]*)$/.test(options.maxLedgerLag)
  ) {
    throw new Error("--max-ledger-lag must be a decimal integer");
  }
  const deployment = JSON.parse(
    await readFile(options.deploymentPath, "utf8"),
  );
  const apiKey = options.apiKeyPath
    ? (await readFile(options.apiKeyPath, "utf8")).trim()
    : undefined;
  const report = await fetchMemeV2RecoveryReport({
    ...options,
    endpoint: deployment.restUrl,
    moduleAddress: deployment.moduleAddress,
    apiKey,
  });
  console.log(
    options.json
      ? JSON.stringify(report, null, 2)
      : formatMemeV2RecoveryReport(report),
  );
  if (!report.compatible) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Meme V2 recovery check failed: ${error.message}`);
  process.exitCode = 2;
});
