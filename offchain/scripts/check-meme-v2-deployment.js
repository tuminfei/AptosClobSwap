import {
  fetchMemeV2DeploymentReport,
  formatMemeV2DeploymentReport,
} from "../src/meme-v2-deployment.js";
import { readFile } from "node:fs/promises";

function takeValue(argv, index, argument) {
  const value = argv[index + 1];
  if (value == null) throw new Error(`Missing value for ${argument}`);
  return value;
}

export function parseArguments(argv) {
  const options = {
    json: false,
    expectedCreationEnabled: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--url") {
      options.endpoint = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--module-address") {
      options.moduleAddress = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--clob-address") {
      options.clobAddress = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--meme-address") {
      options.memeAddress = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--controller-address") {
      options.expectedControllerAddress = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--template-id") {
      options.templateId = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--template-config") {
      options.templateConfig = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--chain-id") {
      options.expectedChainId = takeValue(argv, index, argument);
      index += 1;
    } else if (argument === "--creation-enabled") {
      options.expectedCreationEnabled = true;
    } else if (argument === "--json") {
      options.json = true;
    } else if (argument === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function printHelp() {
  console.log(`Usage: npm run check:meme-v2 -- [options]

Required:
  --url <rest-v1-url>         Aptos REST v1 endpoint
  --module-address <address>  Combined AptosClobSwap package address

Optional:
  --clob-address <address>    Legacy alias for --module-address
  --meme-address <address>    Legacy alias; must equal the package address
  --template-id <u64>         Require an enabled launch/graduation template
  --template-config <path>    Require every on-chain template parameter to match JSON
  --controller-address <a>    Require the exact Controller Object address
  --chain-id <number>         Require an exact chain ID
  --creation-enabled          Expect creation to be enabled (disabled by default)
  --json                      Print machine-readable JSON
  --help                      Show this help`);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) return printHelp();
  if (!options.endpoint) throw new Error("Missing required option: endpoint");
  options.moduleAddress ??= options.clobAddress ?? options.memeAddress;
  if (!options.moduleAddress) {
    throw new Error("Missing required option: moduleAddress");
  }
  if (options.templateConfig != null) {
    const config = JSON.parse(await readFile(options.templateConfig, "utf8"));
    if (options.templateId != null && String(config.templateId) !== options.templateId) {
      throw new Error("--template-id does not match --template-config");
    }
    options.templateId = String(config.templateId);
    options.expectedTemplate = config;
  }
  if (
    options.templateId != null
    && (
      !/^(0|[1-9][0-9]*)$/.test(options.templateId)
      || BigInt(options.templateId) > 18_446_744_073_709_551_615n
    )
  ) {
    throw new Error("--template-id must be a u64 decimal string");
  }
  if (
    options.expectedChainId != null
    && !/^[0-9]+$/.test(options.expectedChainId)
  ) {
    throw new Error("--chain-id must be a non-negative decimal integer");
  }
  const report = await fetchMemeV2DeploymentReport(
    options,
    (url, init) => fetch(url, {
      ...init,
      signal: AbortSignal.timeout(15_000),
    }),
  );
  console.log(
    options.json
      ? JSON.stringify(report, null, 2)
      : formatMemeV2DeploymentReport(report),
  );
  if (!report.compatible) process.exitCode = 1;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  main().catch((error) => {
    console.error(`Meme V2 deployment check failed: ${error.message}`);
    process.exitCode = 2;
  });
}
