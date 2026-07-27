import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  inspectMemeV2AuditFindings,
} from "../src/meme-v2-audit-findings.js";

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--register") {
      options.registerPath = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--source-bundle-sha256") {
      options.sourceBundleSha256 = take(argv, index, option);
      index += 1;
    } else if (option === "--audit-report-sha256") {
      options.auditReportSha256 = take(argv, index, option);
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
  console.log(`Usage: node scripts/check-meme-v2-audit-findings.js [options]

Required:
  --register <path>                 Final audit findings register

Optional bindings:
  --source-bundle-sha256 <digest>   Require the reviewed Move source digest
  --audit-report-sha256 <digest>    Require the independent report digest
  --json                            Print the machine-readable report
  --help                            Show this help

The command fails closed for malformed entries and any open P0, P1, or
confirmed P2 finding. Fixed findings require a Git commit and independently
retested evidence digest. The final release gate additionally requires the
auditor attestation to bind the exact register bytes by SHA-256.`);
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  if (!options.registerPath) throw new Error("--register is required");

  const register = JSON.parse(await readFile(options.registerPath, "utf8"));
  const report = inspectMemeV2AuditFindings(register, {
    sourceBundleSha256: options.sourceBundleSha256,
    auditReportSha256: options.auditReportSha256,
  });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Audit findings: ${report.counts.total}`);
    console.log(
      `Open blockers: P0=${report.counts.openP0} P1=${report.counts.openP1} P2=${report.counts.openAcceptedP2}`,
    );
    console.log(`Result: ${report.pass ? "PASS" : "BLOCKED"}`);
    for (const violation of report.violations) {
      console.log(`  BLOCK ${violation}`);
    }
  }
  if (!report.pass) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Meme V2 audit findings check failed: ${error.message}`);
  process.exitCode = 2;
});
