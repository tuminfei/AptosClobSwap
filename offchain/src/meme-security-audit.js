import { createHash } from "node:crypto";

export const SENSITIVE_MOVE_SYMBOLS = Object.freeze([
  {
    symbol: "generate_controller_signer",
    capability: "Meme controller signer",
    allowedFiles: [
      "sources/aptos_meme_launch_v2/meme_config.move",
      "sources/aptos_meme_launch_v2/meme_registry.move",
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
  {
    symbol: "generate_launch_signer",
    capability: "Per-launch object signer",
    allowedFiles: [
      "sources/aptos_meme_launch_v2/meme_registry.move",
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
  {
    symbol: "withdraw_function",
    capability: "Dispatchable FA withdraw hook",
    allowedFiles: [
      "sources/aptos_meme_launch_v2/meme_config.move",
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
  {
    symbol: "generate_transfer_ref",
    capability: "Meme fungible-asset TransferRef",
    allowedFiles: [
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
  {
    symbol: "generate_burn_ref",
    capability: "Meme fungible-asset BurnRef",
    allowedFiles: [
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
  {
    symbol: "create_and_initialize_market",
    capability: "CLOB market creation adapter",
    allowedFiles: [
      "sources/meme_market_adapter.move",
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
  {
    symbol: "deposit_graduation_liquidity",
    capability: "CLOB graduation liquidity adapter",
    allowedFiles: [
      "sources/meme_market_adapter.move",
      "sources/aptos_meme_launch_v2/meme_launchpad.move",
    ],
  },
]);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function stripMoveComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

function symbolLines(source, symbol) {
  const expression = new RegExp(`\\b${symbol}\\b`, "g");
  const lines = [];
  for (const match of source.matchAll(expression)) {
    lines.push(source.slice(0, match.index).split("\n").length);
  }
  return lines;
}

export function inspectSensitiveMoveCallers(files) {
  const moveFiles = files
    .filter((file) => file.path.endsWith(".move"))
    .map((file) => ({
      ...file,
      normalizedSource: stripMoveComments(String(file.content)),
    }));
  const capabilities = [];
  const violations = [];

  for (const rule of SENSITIVE_MOVE_SYMBOLS) {
    const callers = [];
    for (const file of moveFiles) {
      const lines = symbolLines(file.normalizedSource, rule.symbol);
      if (lines.length === 0) continue;
      callers.push({ path: file.path, lines });
      if (!rule.allowedFiles.includes(file.path)) {
        violations.push({
          type: "unexpected-caller",
          symbol: rule.symbol,
          capability: rule.capability,
          path: file.path,
          lines,
          allowedFiles: rule.allowedFiles,
        });
      }
    }
    const observedPaths = new Set(callers.map((caller) => caller.path));
    for (const requiredFile of rule.allowedFiles) {
      if (!observedPaths.has(requiredFile)) {
        violations.push({
          type: "missing-expected-caller",
          symbol: rule.symbol,
          capability: rule.capability,
          path: requiredFile,
          lines: [],
          allowedFiles: rule.allowedFiles,
        });
      }
    }
    capabilities.push({
      symbol: rule.symbol,
      capability: rule.capability,
      allowedFiles: rule.allowedFiles,
      observedFiles: callers,
    });
  }

  return {
    status: violations.length === 0 ? "pass" : "fail",
    capabilities,
    violations,
  };
}

export function assertSensitiveMoveCallers(files) {
  const report = inspectSensitiveMoveCallers(files);
  if (report.violations.length > 0) {
    const summary = report.violations
      .map((violation) => violation.lines.length > 0
        ? `${violation.symbol} in ${violation.path}:${violation.lines.join(",")}`
        : `${violation.symbol} missing from ${violation.path}`)
      .join("; ");
    throw new Error(`Meme V2 capability caller gate failed: ${summary}`);
  }
  return report;
}

export function buildMemeSecurityManifest(context, files) {
  const sortedFiles = [...files]
    .map((file) => ({
      path: file.path.replaceAll("\\", "/"),
      content: Buffer.isBuffer(file.content)
        ? file.content
        : Buffer.from(String(file.content)),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
  if (sortedFiles.length === 0) {
    throw new Error("Meme V2 audit scope cannot be empty");
  }
  const duplicate = sortedFiles.find(
    (file, index) => index > 0 && file.path === sortedFiles[index - 1].path,
  );
  if (duplicate) {
    throw new Error(`duplicate audit scope path: ${duplicate.path}`);
  }

  const callerGate = assertSensitiveMoveCallers(
    sortedFiles.map((file) => ({
      path: file.path,
      content: file.content.toString("utf8"),
    })),
  );
  const manifestFiles = sortedFiles.map((file) => ({
    path: file.path,
    bytes: file.content.byteLength,
    sha256: sha256(file.content),
  }));
  const sourceBundleSha256 = sha256(
    manifestFiles
      .map((file) => `${file.path}\0${file.sha256}\n`)
      .join(""),
  );

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    auditStatus: "READY_FOR_EXTERNAL_REVIEW",
    packageName: "AptosClobSwap",
    ...context,
    scope: {
      rationale:
        "The complete Move package is in scope because public(package) capabilities cross module boundaries.",
      fileCount: manifestFiles.length,
      sourceBundleSha256,
      files: manifestFiles,
    },
    automatedGates: {
      sensitiveMoveCallers: callerGate,
    },
  };
}
