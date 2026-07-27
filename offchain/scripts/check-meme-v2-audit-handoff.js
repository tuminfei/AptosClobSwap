import path from "node:path";
import {
  verifyMemeV2AuditHandoff,
} from "../src/meme-v2-audit-handoff.js";

function take(argv, index, option) {
  if (argv[index + 1] == null) throw new Error(`Missing value for ${option}`);
  return argv[index + 1];
}

function parse(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--handoff-dir") {
      options.handoffDir = path.resolve(take(argv, index, option));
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
  console.log(`Usage: node scripts/check-meme-v2-audit-handoff.js [options]

Required:
  --handoff-dir <path>  Prepared audit handoff directory

Optional:
  --json                Print the machine-readable verification report
  --help                Show this help

The command verifies the handoff manifest checksum, every inventoried file,
the original Move source bundle SHA-256, and the absence of extra files or
symbolic links. It is read-only and does not sign an audit decision.`);
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  if (!options.handoffDir) throw new Error("--handoff-dir is required");
  const report = await verifyMemeV2AuditHandoff({
    handoffDir: options.handoffDir,
  });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Meme V2 audit handoff: ${report.handoffDir}`);
    console.log(`Source bundle SHA-256: ${report.sourceBundleSha256}`);
    console.log(`Handoff manifest SHA-256: ${report.handoffManifestSha256}`);
    console.log(`Files verified: ${report.fileCount}`);
    console.log("Result: PASS");
  }
}

main().catch((error) => {
  console.error(`Meme V2 audit handoff verification failed: ${error.message}`);
  process.exitCode = 1;
});
