import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectMemeV2CanaryAdmissionWorkspace,
} from "../src/meme-v2-canary-admission-workspace.js";
import {
  buildMemeV2CanaryRun,
  writeNewMemeV2CanaryRun,
} from "../src/meme-v2-canary-run.js";

const defaultProjectDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = {
    actors: [],
    json: false,
    projectDir: defaultProjectDir,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--project-dir") {
      options.projectDir = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--deployment") {
      options.deploymentPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--canary-config") {
      options.canaryConfigPath = path.resolve(take(argv, index, option));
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
    } else if (option === "--output") {
      options.outputPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--actor") {
      options.actors.push(take(argv, index, option));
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
  console.log(`Usage: node scripts/prepare-meme-v2-canary-run.js [options]

Required:
  --actor <address>             Public Devnet actor address; repeat at least twice

Optional paths:
  --project-dir <path>          Aptos CLOB Swap project directory
  --deployment <path>           Closed Devnet canary deployment JSON
  --canary-config <path>        Restricted Devnet canary configuration
  --audit-manifest <path>       Clean Move audit manifest
  --audit-attestation <path>    Independent auditor attestation
  --audit-findings <path>       Final itemized audit findings register
  --audit-handoff-root <path>   Root containing frozen audit handoffs
  --output <path>               New operator run record
  --json                        Print the machine-readable preparation report
  --help                        Show this help

The command reruns the offline canary admission gate, binds the audited source,
attestation, findings, restricted config, deployment addresses, and public
actors into a schema-v2 run record. It writes a new owner-only file and never
overwrites an existing record. It does not read keys, contact RPC, or submit
transactions.`);
}

async function loadJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  if (options.actors.length < 2) {
    throw new Error("--actor must be supplied at least twice");
  }
  const deploymentPath = options.deploymentPath
    ?? path.join(options.projectDir, ".devnet/meme-v2-deployment.json");
  const canaryConfigPath = options.canaryConfigPath
    ?? path.join(options.projectDir, "config/meme-v2.devnet-canary.json");
  const outputPath = options.outputPath
    ?? path.join(path.dirname(deploymentPath), "meme-v2-devnet-run.json");
  const admission = await inspectMemeV2CanaryAdmissionWorkspace({
    ...options,
    canaryConfigPath,
  });
  if (!admission.pass) {
    const report = {
      pass: false,
      outputPath,
      violations: admission.violations,
    };
    console.log(
      options.json
        ? JSON.stringify(report, null, 2)
        : `Canary run preparation BLOCKED:\n${report.violations
          .map((violation) => `  ${violation}`)
          .join("\n")}`,
    );
    process.exitCode = 1;
    return;
  }
  const deployment = await loadJson(deploymentPath);
  const prepared = buildMemeV2CanaryRun({
    admission,
    deployment,
    actors: options.actors,
    preparedAt: new Date().toISOString(),
  });
  if (!prepared.pass) {
    const report = {
      pass: false,
      outputPath,
      violations: prepared.violations,
    };
    console.log(
      options.json
        ? JSON.stringify(report, null, 2)
        : `Canary run preparation BLOCKED:\n${report.violations
          .map((violation) => `  ${violation}`)
          .join("\n")}`,
    );
    process.exitCode = 1;
    return;
  }
  const writtenPath = await writeNewMemeV2CanaryRun(outputPath, prepared.run);
  const report = {
    pass: true,
    outputPath: writtenPath,
    schemaVersion: prepared.run.schemaVersion,
    bindings: prepared.run.bindings,
    actors: prepared.run.actors,
  };
  console.log(
    options.json
      ? JSON.stringify(report, null, 2)
      : [
        `Canary run record: ${writtenPath}`,
        `Audited Git commit: ${report.bindings.auditedGitCommit}`,
        `Module address: ${report.bindings.moduleAddress}`,
        `Actors: ${report.actors.length}`,
        "Result: READY FOR OPERATOR INPUT",
      ].join("\n"),
  );
}

main().catch((error) => {
  console.error(`Meme V2 canary run preparation failed: ${error.message}`);
  process.exitCode = 2;
});
