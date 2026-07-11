import {
  formatDependencyReport,
  fetchDependencyReport,
} from "../src/network-deps.js";

const NETWORK_ENDPOINTS = {
  mainnet: "https://api.mainnet.aptoslabs.com/v1",
  testnet: "https://api.testnet.aptoslabs.com/v1",
  devnet: "https://api.devnet.aptoslabs.com/v1",
};

function parseArguments(argv) {
  const options = { network: "devnet", json: false, url: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") {
      options.json = true;
    } else if (argument === "--network") {
      options.network = argv[++index];
    } else if (argument === "--url") {
      options.url = argv[++index];
    } else if (argument === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function endpointFor(options) {
  const value = options.url ?? NETWORK_ENDPOINTS[options.network];
  if (!value) throw new Error(`Unsupported network: ${options.network}`);
  return value.replace(/\/$/, "");
}

function printHelp() {
  console.log(`Usage: npm run check:network -- [options]

Options:
  --network <testnet|devnet|mainnet>  Aptos Labs network (default: devnet)
  --url <rest-v1-url>                 Custom Aptos REST v1 endpoint
  --json                              Print machine-readable JSON
  --help                              Show this help`);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) return printHelp();
  const endpoint = endpointFor(options);
  const output = await fetchDependencyReport(endpoint, (url, init) => fetch(url, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  }));
  console.log(options.json ? JSON.stringify(output, null, 2) : formatDependencyReport(output, output));
  if (!output.compatible) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Dependency check failed: ${error.message}`);
  process.exitCode = 2;
});
