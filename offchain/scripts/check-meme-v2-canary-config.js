import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { assertMemeV2CanaryConfig } from "../src/meme-v2-canary.js";

function valueAfter(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  if (argv[index + 1] == null) throw new Error(`Missing value for ${name}`);
  return argv[index + 1];
}

function help() {
  console.log(`Usage: node scripts/check-meme-v2-canary-config.js --config <path> [--json]

Validates a Meme V2 configuration against the low-exposure Devnet canary
policy. This does not approve production economic parameters.`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) return help();
  const configPath = valueAfter(argv, "--config");
  if (configPath == null) throw new Error("Missing required option: --config");
  const bytes = await readFile(configPath);
  const config = JSON.parse(bytes.toString("utf8"));
  const report = {
    ...assertMemeV2CanaryConfig(config),
    configSha256: createHash("sha256").update(bytes).digest("hex"),
  };
  if (argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Meme V2 canary policy: ${report.policy}`);
    console.log(`Template ID: ${report.templateId}`);
    console.log(`Config SHA-256: ${report.configSha256}`);
    console.log("Result: PASS");
  }
}

main().catch((error) => {
  console.error(`Meme V2 canary config check failed: ${error.message}`);
  process.exitCode = 1;
});
