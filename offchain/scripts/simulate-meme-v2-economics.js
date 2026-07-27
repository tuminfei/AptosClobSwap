#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertMemeV2EconomicReport } from "../src/meme-v2-economics.js";

const projectDir = fileURLToPath(new URL("../../", import.meta.url));

function usage() {
  console.log(`Usage: node scripts/simulate-meme-v2-economics.js [options]

Options:
  --config <path>   Economic parameter JSON
  --output <path>   Deterministic simulation report JSON
  --help            Show this help

Defaults:
  --config ${path.join(projectDir, "config/meme-v2.economics-v1.json")}
  --output ${path.join(projectDir, "docs/evidence/meme-v2-economics-v1.json")}`);
}

function parseArgs(argv) {
  const options = {
    configPath: path.join(projectDir, "config/meme-v2.economics-v1.json"),
    outputPath: path.join(projectDir, "docs/evidence/meme-v2-economics-v1.json"),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help") options.help = true;
    else if (argument === "--config") options.configPath = path.resolve(argv[++index] ?? "");
    else if (argument === "--output") options.outputPath = path.resolve(argv[++index] ?? "");
    else throw new Error(`unknown argument: ${argument}`);
  }
  return options;
}

try {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    process.exit(0);
  }
  const source = await readFile(options.configPath);
  const config = JSON.parse(source);
  const report = assertMemeV2EconomicReport(config, {
    configSha256: createHash("sha256").update(source).digest("hex"),
  });
  await mkdir(path.dirname(options.outputPath), { recursive: true });
  await writeFile(options.outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Meme V2 economic simulation passed: ${options.outputPath}`);
  console.log(`  Graduation trades: ${report.graduation.trades}`);
  console.log(`  Graduation gross APT: ${report.graduation.grossAptIn} octas`);
  console.log(`  Initial CLOB orders: ${report.initialLiquidity.orders.length}`);
} catch (error) {
  console.error(`Meme V2 economic simulation failed: ${error.message}`);
  process.exit(1);
}
