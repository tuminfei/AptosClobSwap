import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildMemeV2DevnetCanaryEvidence,
} from "../src/meme-v2-devnet-evidence.js";
import { inspectMemeV2CanaryConfig } from "../src/meme-v2-canary.js";
import {
  REQUIRED_CANARY_TRANSACTIONS,
} from "../src/meme-v2-release-acceptance.js";
import {
  inspectMemeV2CanaryRunBindings,
} from "../src/meme-v2-canary-run.js";

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = { allowedRpcHosts: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--deployment") {
      options.deploymentPath = take(argv, index, option);
      index += 1;
    } else if (option === "--audit-manifest") {
      options.auditManifestPath = take(argv, index, option);
      index += 1;
    } else if (option === "--canary-config") {
      options.canaryConfigPath = take(argv, index, option);
      index += 1;
    } else if (option === "--run") {
      options.runPath = take(argv, index, option);
      index += 1;
    } else if (option === "--evidence-output") {
      options.evidenceOutputPath = take(argv, index, option);
      index += 1;
    } else if (option === "--gas-output") {
      options.gasOutputPath = take(argv, index, option);
      index += 1;
    } else if (option === "--api-key-file") {
      options.apiKeyPath = take(argv, index, option);
      index += 1;
    } else if (option === "--allow-rpc-host") {
      options.allowedRpcHosts.push(take(argv, index, option));
      index += 1;
    } else if (option === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${option}`);
    }
  }
  return options;
}

function help() {
  console.log(`Usage: node scripts/build-meme-v2-devnet-evidence.js [options]

Required:
  --deployment <path>       Final Meme V2 Devnet canary deployment JSON
  --audit-manifest <path>   Clean, release-eligible Move audit manifest
  --canary-config <path>    Reviewed devnet-canary-v1 configuration
  --run <path>              Operator run record with observations and 16 hashes

Optional:
  --evidence-output <path>  Canary evidence JSON
  --gas-output <path>       Devnet Gas report JSON
  --api-key-file <path>     Aptos REST Bearer key file
  --allow-rpc-host <host>   Allow a non-default HTTPS RPC hostname; repeatable
  --help                    Show this help

This command is read-only. It never loads an Aptos private key or submits a
transaction. Local preflight must pass before it requests transactions and View
state from Aptos Devnet.`);
}

async function loadJson(filePath) {
  const bytes = await readFile(path.resolve(filePath));
  return { bytes, value: JSON.parse(bytes.toString("utf8")) };
}

function preflight({
  deployment,
  auditManifest,
  auditManifestBytes,
  canaryConfig,
  configBytes,
  run,
}) {
  if (deployment.network !== "devnet" || String(deployment.chainId) !== "243") {
    throw new Error("deployment must be Aptos Devnet chain ID 243");
  }
  if (
    deployment.deploymentMode !== "devnet-canary"
    || deployment.canaryPolicy !== "devnet-canary-v1"
  ) {
    throw new Error("deployment must be a devnet-canary-v1 deployment");
  }
  if (
    auditManifest.scopeDirty !== false
    || auditManifest.releaseEligible !== true
    || auditManifest.automatedGates?.sensitiveMoveCallers?.status !== "pass"
  ) {
    throw new Error(
      "audit manifest must be clean, release eligible, and pass the caller gate",
    );
  }
  if (run.gitCommit !== auditManifest.gitCommit) {
    throw new Error("run.gitCommit must match the audit manifest");
  }
  const runBindings = inspectMemeV2CanaryRunBindings({
    run,
    deployment,
    auditManifest,
    auditManifestBytes,
    canaryConfigBytes: configBytes,
  });
  if (!runBindings.pass) {
    throw new Error(`run bindings failed: ${runBindings.violations.join("; ")}`);
  }
  const configReport = inspectMemeV2CanaryConfig(canaryConfig);
  if (!configReport.pass) {
    throw new Error(
      `canary config failed: ${configReport.violations.join("; ")}`,
    );
  }
  const configHash = createHash("sha256").update(configBytes).digest("hex");
  if (deployment.canaryConfigSha256 !== configHash) {
    throw new Error("deployment canary config hash does not match the file");
  }
  const scenarios = new Set(
    Array.isArray(run.transactions)
      ? run.transactions.map(({ scenario }) => scenario)
      : [],
  );
  const missing = REQUIRED_CANARY_TRANSACTIONS.filter(
    (scenario) => !scenarios.has(scenario),
  );
  if (missing.length > 0) {
    throw new Error(`run is missing transaction scenarios: ${missing.join(", ")}`);
  }
  if (run.transactions.length !== REQUIRED_CANARY_TRANSACTIONS.length) {
    throw new Error(
      `run must contain exactly ${REQUIRED_CANARY_TRANSACTIONS.length} transactions`,
    );
  }
  const hashes = new Set();
  for (const [index, transaction] of run.transactions.entries()) {
    if (!/^0x[0-9a-f]{64}$/.test(String(transaction.transactionHash ?? ""))) {
      throw new Error(`run.transactions[${index}] has an invalid transaction hash`);
    }
    if (hashes.has(transaction.transactionHash)) {
      throw new Error("run contains a duplicate transaction hash");
    }
    hashes.add(transaction.transactionHash);
  }
  const startedAt = Date.parse(run.startedAt);
  const endedAt = Date.parse(run.endedAt);
  if (
    !Number.isFinite(startedAt)
    || !Number.isFinite(endedAt)
    || startedAt >= endedAt
  ) {
    throw new Error("run must declare a valid startedAt/endedAt window");
  }
  const actors = Array.isArray(run.actors) ? run.actors : [];
  if (
    actors.length < 2
    || actors.some((actor) => !/^0x[0-9a-fA-F]{1,64}$/.test(actor))
  ) {
    throw new Error("run must declare at least two Aptos actor addresses");
  }
}

function approvedEndpoint(restUrl, allowedRpcHosts) {
  const endpoint = new URL(restUrl);
  if (endpoint.protocol !== "https:") {
    throw new Error("Devnet evidence RPC must use HTTPS");
  }
  const allowed = new Set([
    "api.devnet.aptoslabs.com",
    ...allowedRpcHosts,
  ]);
  if (!allowed.has(endpoint.hostname)) {
    throw new Error(
      `RPC hostname ${endpoint.hostname} is not approved; use --allow-rpc-host ${endpoint.hostname}`,
    );
  }
  return endpoint.toString().replace(/\/$/, "");
}

async function requestJson(url, apiKey, init = {}) {
  const headers = new Headers(init.headers);
  if (apiKey) headers.set("authorization", `Bearer ${apiKey}`);
  const response = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${init.method ?? "GET"} ${url} returned non-JSON (${response.status})`);
  }
  if (!response.ok) {
    throw new Error(
      `${init.method ?? "GET"} ${url} failed (${response.status}): ${JSON.stringify(body)}`,
    );
  }
  return body;
}

async function view(endpoint, apiKey, functionId, argumentsList = []) {
  return requestJson(`${endpoint}/view`, apiKey, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      function: functionId,
      type_arguments: [],
      arguments: argumentsList,
    }),
  });
}

async function writeJson(filePath, value) {
  const absolutePath = path.resolve(filePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, `${JSON.stringify(value, null, 2)}\n`);
  return absolutePath;
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  for (const name of [
    "deploymentPath",
    "auditManifestPath",
    "canaryConfigPath",
    "runPath",
  ]) {
    if (!options[name]) {
      throw new Error(`Missing required option for ${name}`);
    }
  }

  const [
    { value: deployment },
    { bytes: auditManifestBytes, value: auditManifest },
    { bytes: canaryConfigBytes, value: canaryConfig },
    { value: run },
  ] = await Promise.all([
    loadJson(options.deploymentPath),
    loadJson(options.auditManifestPath),
    loadJson(options.canaryConfigPath),
    loadJson(options.runPath),
  ]);
  preflight({
    deployment,
    auditManifest,
    auditManifestBytes,
    canaryConfig,
    configBytes: canaryConfigBytes,
    run,
  });

  const endpoint = approvedEndpoint(
    deployment.restUrl,
    options.allowedRpcHosts,
  );
  const apiKey = options.apiKeyPath
    ? (await readFile(path.resolve(options.apiKeyPath), "utf8")).trim()
    : "";
  const ledger = await requestJson(endpoint, apiKey);
  if (String(ledger.chain_id) !== "243") {
    throw new Error(`connected endpoint chain ID is ${ledger.chain_id}, expected 243`);
  }

  const transactionPairs = await Promise.all(
    run.transactions.map(async ({ transactionHash }) => [
      transactionHash,
      await requestJson(
        `${endpoint}/transactions/by_hash/${transactionHash}`,
        apiKey,
      ),
    ]),
  );
  const [creationState, adapterState] = await Promise.all([
    view(
      endpoint,
      apiKey,
      `${deployment.moduleAddress}::meme_config::creation_enabled`,
    ),
    view(
      endpoint,
      apiKey,
      `${deployment.moduleAddress}::meme_market_adapter::is_integrator_authorized`,
      [deployment.controllerAddress],
    ),
  ]);
  const { evidence, gasReport } = buildMemeV2DevnetCanaryEvidence({
    deployment,
    auditManifest,
    auditManifestBytes,
    canaryConfig,
    canaryConfigBytes,
    run,
    transactions: new Map(transactionPairs),
    creationEnabled: creationState[0] === true || creationState[0] === "true",
    adapterAuthorized: adapterState[0] === true || adapterState[0] === "true",
  });
  evidence.chainLedgerVersion = String(ledger.ledger_version);

  const evidenceOutput = options.evidenceOutputPath
    ?? path.resolve(path.dirname(options.deploymentPath), "meme-v2-devnet-canary-evidence.json");
  const gasOutput = options.gasOutputPath
    ?? path.resolve(path.dirname(options.deploymentPath), "meme-v2-devnet-gas-report.json");
  const evidencePath = await writeJson(evidenceOutput, evidence);
  if (!evidence.passed || gasReport == null) {
    console.error(`Devnet canary evidence is BLOCKED: ${evidence.violations.join("; ")}`);
    console.error(`Evidence: ${evidencePath}`);
    process.exitCode = 1;
    return;
  }
  const gasPath = await writeJson(gasOutput, gasReport);
  console.log(`Verified transactions: ${evidence.transactions.length}`);
  console.log(`Chain ledger version: ${evidence.chainLedgerVersion}`);
  console.log(`Canary evidence: ${evidencePath}`);
  console.log(`Devnet Gas report: ${gasPath}`);
  console.log("Result: PASS");
}

main().catch((error) => {
  console.error(`Meme V2 Devnet evidence failed: ${error.message}`);
  process.exitCode = 2;
});
