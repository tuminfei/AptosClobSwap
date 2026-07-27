#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertMemeV2ThreatModel } from "../src/meme-v2-threat-model.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));

function valueAfter(argv, name, fallback) {
  const index = argv.indexOf(name);
  if (index === -1) return fallback;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return path.resolve(argv[index + 1]);
}

function help() {
  console.log(`Usage: node scripts/check-meme-v2-threat-model.js [options]

Options:
  --model <path>  Threat model JSON
  --json          Print the complete validation report
  --help          Show this help

Default model:
  ${path.join(projectDir, "docs/evidence/meme-v2-threat-model-v1.json")}`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const modelPath = valueAfter(
    argv,
    "--model",
    path.join(projectDir, "docs/evidence/meme-v2-threat-model-v1.json"),
  );
  const bytes = await readFile(modelPath);
  const report = {
    ...assertMemeV2ThreatModel(JSON.parse(bytes)),
    modelSha256: createHash("sha256").update(bytes).digest("hex"),
  };
  if (argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`Meme V2 threat model: ${report.modelId}`);
  console.log(`Threats: ${report.threatCount}`);
  console.log(`Highest residual risk: ${report.highestResidualRisk}`);
  console.log(`Model SHA-256: ${report.modelSha256}`);
  console.log("Result: PASS (independent external review still required)");
}

main().catch((error) => {
  console.error(`Meme V2 threat model check failed: ${error.message}`);
  process.exitCode = 1;
});
