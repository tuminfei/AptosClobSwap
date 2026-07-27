import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  prepareMemeV2ReleaseBundle,
} from "../src/meme-v2-release-bundle.js";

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
    json: false,
    projectDir: defaultProjectDir,
    requireComplete: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--project-dir") {
      options.projectDir = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--release-dir") {
      options.releaseDir = path.resolve(take(argv, index, option));
      index += 1;
    } else if (option === "--require-complete") {
      options.requireComplete = true;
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
  console.log(`Usage: node scripts/prepare-meme-v2-release.js [options]

Options:
  --project-dir <path>   Aptos CLOB Swap project directory
  --release-dir <path>   Destination directory (default .release)
  --require-complete     Fail when a generated source artifact is unavailable
  --json                 Print the machine-readable preparation report
  --help                 Show this help

The command copies only known JSON evidence and templates, rejects sensitive
credential keys, writes new files with owner-only permissions, and never
overwrites an existing release artifact. Generated Devnet evidence is preferred
over templates when available.`);
}

function format(report) {
  const lines = [
    `Meme V2 release workspace: ${report.releaseDir}`,
    `Created ${report.summary.created}, unchanged ${report.summary.unchanged}, preserved ${report.summary.preserved}, missing source ${report.summary.missingSource}`,
  ];
  for (const artifact of report.artifacts) {
    lines.push(
      `  ${artifact.status.toUpperCase()} ${artifact.destination} <- ${artifact.source}`,
    );
  }
  lines.push(
    report.complete
      ? "Workspace inputs collected. Complete the review fields, then run check:meme-v2-readiness and check:meme-v2-release."
      : "Workspace scaffolded. Missing generated Devnet artifacts remain release blockers.",
  );
  return lines.join("\n");
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return help();
  const report = await prepareMemeV2ReleaseBundle(options);
  const output = {
    ...report,
    generatedAt: new Date().toISOString(),
  };
  console.log(options.json ? JSON.stringify(output, null, 2) : format(output));
  if (options.requireComplete && !report.complete) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Meme V2 release workspace preparation failed: ${error.message}`);
  process.exitCode = 2;
});
