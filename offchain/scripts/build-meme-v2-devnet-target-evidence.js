#!/usr/bin/env node
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMemeV2DevnetTargetEvidence } from "../src/meme-v2-devnet-target.js";
import { REQUIRED_MODULES } from "../src/network-deps.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));
const OFFICIAL_DEVNET_HOST = "api.devnet.aptoslabs.com";

function valueAfter(argv, name, fallback = null) {
  const index = argv.indexOf(name);
  if (index === -1) return fallback;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function valuesAfter(argv, name) {
  const values = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === name) {
      if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
      values.push(argv[index + 1]);
      index += 1;
    }
  }
  return values;
}

function help() {
  console.log(`Usage: node scripts/build-meme-v2-devnet-target-evidence.js [options]

Options:
  --deployment <path>       Devnet deployment JSON
  --output <path>           Evidence output JSON
  --api-key-file <path>     Optional RPC bearer token file
  --allow-rpc-host <host>   Allow an exact non-official HTTPS RPC hostname
  --help                    Show this help

Defaults:
  --deployment ${path.join(projectDir, ".devnet/deployment.json")}
  --output ${path.join(projectDir, ".devnet/meme-v2-target-evidence.json")}

This command is read-only. It does not load an Aptos profile or submit a
transaction.`);
}

function approveEndpoint(value, allowedHosts) {
  const endpoint = new URL(value);
  if (endpoint.protocol !== "https:") {
    throw new Error("Devnet evidence RPC must use HTTPS");
  }
  const approved = new Set([OFFICIAL_DEVNET_HOST, ...allowedHosts]);
  if (!approved.has(endpoint.hostname)) {
    throw new Error(
      `RPC host ${endpoint.hostname} is not approved; pass --allow-rpc-host ${endpoint.hostname}`,
    );
  }
  return endpoint.toString().replace(/\/$/, "");
}

async function requestJson(url, headers) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `${response.status} ${response.statusText} from ${url}: ${body.slice(0, 300)}`,
    );
  }
  return response.json();
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const deploymentPath = path.resolve(valueAfter(
    argv,
    "--deployment",
    path.join(projectDir, ".devnet/deployment.json"),
  ));
  const outputPath = path.resolve(valueAfter(
    argv,
    "--output",
    path.join(projectDir, ".devnet/meme-v2-target-evidence.json"),
  ));
  const deploymentBytes = await readFile(deploymentPath);
  const deployment = JSON.parse(deploymentBytes);
  if (deployment.network !== "devnet") {
    throw new Error("deployment.network must equal devnet");
  }
  const endpoint = approveEndpoint(
    deployment.restUrl,
    valuesAfter(argv, "--allow-rpc-host"),
  );
  const apiKeyFile = valueAfter(argv, "--api-key-file");
  const apiKey = apiKeyFile == null ? "" : (await readFile(apiKeyFile, "utf8")).trim();
  const headers = {
    accept: "application/json",
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  };
  const ledger = await requestJson(endpoint, headers);
  const ledgerVersion = String(ledger.ledger_version);
  if (!/^(0|[1-9][0-9]*)$/.test(ledgerVersion)) {
    throw new Error("Devnet ledger returned an invalid ledger_version");
  }
  const atVersion = `ledger_version=${encodeURIComponent(ledgerVersion)}`;
  const target = deployment.moduleAddress;
  const [packageRegistry, targetModules, ...dependencyLists] = await Promise.all([
    requestJson(
      `${endpoint}/accounts/${target}/resource/0x1::code::PackageRegistry?${atVersion}`,
      headers,
    ),
    requestJson(`${endpoint}/accounts/${target}/modules?${atVersion}`, headers),
    ...Object.keys(REQUIRED_MODULES).map((address) =>
      requestJson(`${endpoint}/accounts/${address}/modules?${atVersion}`, headers)),
  ]);
  const dependencyModulesByAddress = Object.fromEntries(
    Object.keys(REQUIRED_MODULES).map((address, index) => [
      address,
      dependencyLists[index],
    ]),
  );
  const evidence = buildMemeV2DevnetTargetEvidence({
    deployment,
    deploymentBytes,
    endpoint,
    ledger,
    packageRegistry,
    targetModules,
    dependencyModulesByAddress,
  });
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
  if (!evidence.passed) {
    throw new Error(evidence.violations.join("; "));
  }
  console.log(`Meme V2 Devnet target evidence: ${outputPath}`);
  console.log(`  Chain ID / ledger: ${evidence.chainId} / ${evidence.ledgerVersion}`);
  console.log(
    `  Upgrade policy: ${evidence.target.upgradePolicy.name} (${evidence.target.upgradePolicy.code})`,
  );
  console.log(`  Upgrade number: ${evidence.target.upgradeNumber}`);
  console.log(`  0x5/0x7 ABI gate: PASS`);
  console.log(
    `  Meme V2 already published: ${evidence.target.memeV2AlreadyPublished}`,
  );
}

main().catch((error) => {
  console.error(`Meme V2 Devnet target evidence failed: ${error.message}`);
  process.exitCode = 1;
});
