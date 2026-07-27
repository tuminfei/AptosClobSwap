import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectMemeV2CanaryAdmissionWorkspace,
} from "../src/meme-v2-canary-admission-workspace.js";

const defaultProjectDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = { projectDir: defaultProjectDir, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--project-dir") {
      options.projectDir = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--audit-manifest") {
      options.auditManifestPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--audit-attestation") {
      options.auditAttestationPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--audit-findings") {
      options.auditFindingsPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--audit-handoff-root") {
      options.auditHandoffRoot = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--canary-config") {
      options.canaryConfigPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--json") {
      options.json = true;
    } else if (option === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${option}`);
    }
  }
  return options;
}

function help() {
  console.log(`Usage: node scripts/check-meme-v2-canary-admission.js [options]

Required:
  --canary-config <path>       Restricted Devnet canary configuration

Optional paths:
  --project-dir <path>         Aptos CLOB Swap project directory
  --audit-manifest <path>      Clean Move audit manifest
  --audit-attestation <path>   Independent auditor attestation
  --audit-findings <path>      Final itemized audit findings register
  --audit-handoff-root <path>  Root containing frozen audit handoffs
  --json                       Print the machine-readable report
  --help                       Show this help

This offline, fail-closed gate runs before Devnet canary deployment. It binds
the current clean Move Git scope to the reviewed manifest, signed audit report,
closed P0/P1/P2 findings, verified frozen handoff, and restricted canary config.
It does not read keys, contact Aptos RPC, or submit transactions.`);
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  if (!options.canaryConfigPath) throw new Error("--canary-config is required");
  const report = await inspectMemeV2CanaryAdmissionWorkspace(options);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Canary policy: ${report.canaryPolicy}`);
    console.log(`Source bundle SHA-256: ${report.sourceBundleSha256}`);
    console.log(`Canary config SHA-256: ${report.canaryConfigSha256}`);
    console.log(`Result: ${report.pass ? "PASS" : "BLOCKED"}`);
    for (const violation of report.violations) {
      console.log(`  BLOCK ${violation}`);
    }
  }
  if (!report.pass) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Meme V2 canary admission failed: ${error.message}`);
  process.exitCode = 2;
});
