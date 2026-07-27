import { createHash } from "node:crypto";
import { buildGasReport } from "./gas-report.js";
import { inspectMemeV2CanaryConfig } from "./meme-v2-canary.js";
import {
  REQUIRED_CANARY_CHECKS,
  REQUIRED_CANARY_TRANSACTIONS,
} from "./meme-v2-release-acceptance.js";
import {
  inspectMemeV2CanaryRunBindings,
} from "./meme-v2-canary-run.js";

const SHA256 = /^[0-9a-f]{64}$/;
const TRANSACTION_HASH = /^0x[0-9a-f]{64}$/;

const OBSERVED_CHECKS = Object.freeze([
  "preGraduationTransferRejected",
  "deadlineRejected",
  "slippageRejected",
  "adapterRevocationRejectedGraduation",
  "indexRebuildReconciled",
]);

export const DEVNET_CANARY_TRANSACTION_SPECS = Object.freeze({
  create_meme: {
    module: "meme_launchpad",
    functions: ["create_meme"],
    events: ["::meme_events::MemeCreated"],
  },
  curve_buy: {
    module: "meme_launchpad",
    functions: ["buy_exact_in"],
    events: ["::meme_events::CurveTrade"],
    eventData: { is_buy: true },
  },
  curve_sell: {
    module: "meme_launchpad",
    functions: ["sell_exact_in"],
    events: ["::meme_events::CurveTrade"],
    eventData: { is_buy: false },
  },
  admin_buy_pause: {
    module: "meme_launchpad",
    functions: ["set_buy_paused"],
    events: ["::meme_events::LaunchStatusChanged"],
    lastArgument: true,
    eventData: { new_status: "2" },
  },
  admin_buy_resume: {
    module: "meme_launchpad",
    functions: ["set_buy_paused"],
    events: ["::meme_events::LaunchStatusChanged"],
    lastArgument: false,
    eventData: { new_status: "1" },
  },
  emergency_pause: {
    module: "meme_launchpad",
    functions: ["set_emergency_paused"],
    events: ["::meme_events::LaunchStatusChanged"],
    lastArgument: true,
    eventData: { new_status: "6" },
  },
  emergency_resume: {
    module: "meme_launchpad",
    functions: ["set_emergency_paused"],
    events: ["::meme_events::LaunchStatusChanged"],
    lastArgument: false,
    eventData: { new_status: "1" },
  },
  automatic_graduation: {
    module: "meme_launchpad",
    functions: ["buy_exact_in_and_graduate"],
    events: ["::meme_events::MemeGraduated"],
  },
  permissionless_graduation: {
    module: "meme_launchpad",
    functions: ["graduate"],
    events: ["::meme_events::MemeGraduated"],
  },
  clob_maker_order: {
    module: "swap_router",
    functions: ["place_limit_order_with_client_id"],
    events: ["::swap_events::OrderPlaced"],
  },
  clob_ioc_fill: {
    module: "swap_router",
    functions: ["swap_exact_in"],
    events: ["::swap_events::SwapExecuted"],
  },
  cancel_order: {
    module: "swap_router",
    functions: ["cancel_order", "cancel_order_by_client_id"],
    events: [
      "::swap_events::OrderCancelled",
      "::swap_events::OrderCancelledByClientId",
    ],
  },
  vault_withdraw: {
    module: "swap_vault",
    functions: ["withdraw"],
    events: ["::swap_vault::Withdrawn"],
  },
  adapter_revoke: {
    module: "meme_market_adapter",
    functions: ["set_integrator"],
    events: ["::meme_market_adapter::IntegratorAuthorizationChanged"],
    lastArgument: false,
    eventData: { enabled: false },
  },
  adapter_reauthorize: {
    module: "meme_market_adapter",
    functions: ["set_integrator"],
    events: ["::meme_market_adapter::IntegratorAuthorizationChanged"],
    lastArgument: true,
    eventData: { enabled: true },
  },
  creation_close: {
    module: "meme_config",
    functions: ["set_creation_enabled"],
    events: ["::meme_config::CreationStatusChanged"],
    lastArgument: false,
    eventData: { enabled: false },
  },
});

function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function canonicalAddress(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
    return null;
  }
  return `0x${value.slice(2).toLowerCase().padStart(64, "0")}`;
}

function sameAddress(left, right) {
  const normalized = canonicalAddress(left);
  return normalized != null && normalized === canonicalAddress(right);
}

function valueEquals(actual, expected) {
  if (typeof expected === "boolean") {
    return actual === expected || String(actual) === String(expected);
  }
  return String(actual) === String(expected);
}

function transactionTime(transaction) {
  const micros = String(transaction.timestamp ?? "");
  if (!/^(0|[1-9][0-9]*)$/.test(micros)) return null;
  return Number(BigInt(micros) / 1_000n);
}

function requireCondition(violations, condition, message) {
  if (!condition) violations.push(message);
}

function verifyObservation(violations, name, observation) {
  if (!isObject(observation)) {
    violations.push(`run.observations.${name} must be an object`);
    return;
  }
  requireCondition(
    violations,
    observation.passed === true,
    `run.observations.${name}.passed must equal true`,
  );
  requireCondition(
    violations,
    typeof observation.evidence === "string"
      && observation.evidence.trim().length >= 8
      && !/pending/i.test(observation.evidence),
    `run.observations.${name}.evidence must describe retained evidence`,
  );
  requireCondition(
    violations,
    typeof observation.reviewedBy === "string"
      && observation.reviewedBy.trim() !== ""
      && !/pending/i.test(observation.reviewedBy),
    `run.observations.${name}.reviewedBy must identify the reviewer`,
  );
}

function verifyTransaction(
  violations,
  scenario,
  requestedHash,
  transaction,
  context,
) {
  const spec = DEVNET_CANARY_TRANSACTION_SPECS[scenario];
  const path = `transactions.${scenario}`;
  if (!isObject(transaction)) {
    violations.push(`${path} was not returned by Devnet`);
    return null;
  }
  requireCondition(
    violations,
    transaction.type === "user_transaction",
    `${path}.type must equal user_transaction`,
  );
  requireCondition(
    violations,
    transaction.success === true,
    `${path} must be a successful committed transaction`,
  );
  requireCondition(
    violations,
    transaction.hash === requestedHash,
    `${path}.hash must match the requested hash`,
  );
  requireCondition(
    violations,
    context.actors.has(canonicalAddress(transaction.sender)),
    `${path}.sender must be one of the declared actors`,
  );

  const functionId = transaction.payload?.function;
  const expectedFunctions = spec.functions.map(
    (name) => `${context.moduleAddress}::${spec.module}::${name}`,
  );
  const [functionAddress, functionModule, functionName] =
    String(functionId ?? "").split("::");
  requireCondition(
    violations,
    sameAddress(functionAddress, context.moduleAddress)
      && functionModule === spec.module
      && spec.functions.includes(functionName),
    `${path}.payload.function must be ${expectedFunctions.join(" or ")}`,
  );
  const argumentsList = transaction.payload?.arguments;
  if (Object.hasOwn(spec, "lastArgument")) {
    const lastArgument = Array.isArray(argumentsList)
      ? argumentsList.at(-1)
      : undefined;
    requireCondition(
      violations,
      valueEquals(lastArgument, spec.lastArgument),
      `${path} must use final argument ${spec.lastArgument}`,
    );
  }

  const events = Array.isArray(transaction.events) ? transaction.events : [];
  const matchingEvent = events.find((event) =>
    spec.events.some((suffix) => String(event.type).endsWith(suffix))
    && Object.entries(spec.eventData ?? {}).every(
      ([name, expected]) => valueEquals(event.data?.[name], expected),
    ));
  requireCondition(
    violations,
    matchingEvent != null,
    `${path} is missing expected event ${spec.events.join(" or ")}`,
  );

  const timestampMs = transactionTime(transaction);
  requireCondition(
    violations,
    timestampMs != null
      && timestampMs >= context.startedAt
      && timestampMs <= context.endedAt,
    `${path}.timestamp must be inside the declared canary window`,
  );
  for (const field of ["version", "gas_used", "max_gas_amount"]) {
    requireCondition(
      violations,
      /^(0|[1-9][0-9]*)$/.test(String(transaction[field] ?? "")),
      `${path}.${field} must be a decimal integer`,
    );
  }

  return {
    scenario,
    transactionHash: transaction.hash,
    function: functionId,
    sender: transaction.sender,
    version: String(transaction.version),
    timestamp: String(transaction.timestamp),
    gasUsed: String(transaction.gas_used),
    maxGasAmount: String(transaction.max_gas_amount),
  };
}

export function buildMemeV2DevnetCanaryEvidence(input) {
  const {
    deployment,
    auditManifest,
    auditManifestBytes,
    canaryConfig,
    canaryConfigBytes,
    run,
    transactions,
    creationEnabled,
    adapterAuthorized,
  } = input;
  const violations = [];
  const moduleAddress = deployment?.moduleAddress;
  const controllerAddress = deployment?.controllerAddress;
  const configInspection = inspectMemeV2CanaryConfig(canaryConfig);
  const canaryConfigSha256 = Buffer.isBuffer(canaryConfigBytes)
    ? createHash("sha256").update(canaryConfigBytes).digest("hex")
    : null;
  const runBindings = inspectMemeV2CanaryRunBindings({
    run,
    deployment,
    auditManifest,
    auditManifestBytes,
    canaryConfigBytes,
  });
  violations.push(
    ...runBindings.violations.map((violation) => `run binding: ${violation}`),
  );

  requireCondition(
    violations,
    deployment?.network === "devnet" && String(deployment?.chainId) === "243",
    "deployment must be Aptos Devnet chain ID 243",
  );
  requireCondition(
    violations,
    deployment?.deploymentMode === "devnet-canary",
    "deployment.deploymentMode must equal devnet-canary",
  );
  requireCondition(
    violations,
    deployment?.canaryPolicy === "devnet-canary-v1",
    "deployment.canaryPolicy must equal devnet-canary-v1",
  );
  requireCondition(
    violations,
    canonicalAddress(moduleAddress) != null
      && sameAddress(deployment?.clobAddress, moduleAddress)
      && sameAddress(deployment?.memeAddress, moduleAddress),
    "deployment CLOB and Meme addresses must match moduleAddress",
  );
  requireCondition(
    violations,
    canonicalAddress(controllerAddress) != null,
    "deployment.controllerAddress must be an Aptos address",
  );
  requireCondition(
    violations,
    configInspection.pass,
    `canary config must pass devnet-canary-v1: ${configInspection.violations.join("; ")}`,
  );
  requireCondition(
    violations,
    canaryConfigSha256 != null
      && deployment?.canaryConfigSha256 === canaryConfigSha256,
    "deployment.canaryConfigSha256 must match the config bytes",
  );

  const sourceBundleSha256 = auditManifest?.scope?.sourceBundleSha256;
  requireCondition(
    violations,
    auditManifest?.scopeDirty === false
      && auditManifest?.releaseEligible === true
      && auditManifest?.automatedGates?.sensitiveMoveCallers?.status === "pass",
    "audit manifest must be clean, release eligible, and pass the caller gate",
  );
  requireCondition(
    violations,
    typeof sourceBundleSha256 === "string" && SHA256.test(sourceBundleSha256),
    "audit manifest source bundle hash must be a SHA-256 digest",
  );
  requireCondition(
    violations,
    run?.gitCommit === auditManifest?.gitCommit,
    "run.gitCommit must match the audit manifest",
  );

  const startedAt = Date.parse(run?.startedAt);
  const endedAt = Date.parse(run?.endedAt);
  requireCondition(
    violations,
    Number.isFinite(startedAt)
      && Number.isFinite(endedAt)
      && startedAt < endedAt,
    "run must declare a valid startedAt/endedAt window",
  );
  const actorList = Array.isArray(run?.actors) ? run.actors : [];
  const actors = new Set(actorList.map(canonicalAddress).filter(Boolean));
  requireCondition(
    violations,
    actors.size >= 2 && actors.size === actorList.length,
    "run.actors must contain at least two unique Aptos addresses",
  );

  for (const name of OBSERVED_CHECKS) {
    verifyObservation(violations, name, run?.observations?.[name]);
  }
  requireCondition(
    violations,
    creationEnabled === false,
    "on-chain Meme creation must be disabled when evidence is generated",
  );
  requireCondition(
    violations,
    adapterAuthorized === true,
    "Controller Adapter authorization must be restored when evidence is generated",
  );

  const requested = Array.isArray(run?.transactions) ? run.transactions : [];
  const requestedByScenario = new Map();
  const requestedHashes = new Set();
  for (const [index, item] of requested.entries()) {
    if (!isObject(item) || !REQUIRED_CANARY_TRANSACTIONS.includes(item.scenario)) {
      violations.push(`run.transactions[${index}] has an unknown scenario`);
      continue;
    }
    if (requestedByScenario.has(item.scenario)) {
      violations.push(`run.transactions contains duplicate scenario ${item.scenario}`);
    } else {
      requestedByScenario.set(item.scenario, item.transactionHash);
    }
    if (!TRANSACTION_HASH.test(String(item.transactionHash ?? ""))) {
      violations.push(
        `run.transactions.${item.scenario} must contain a lowercase Aptos transaction hash`,
      );
    } else if (requestedHashes.has(item.transactionHash)) {
      violations.push("run.transactions contains a duplicate transaction hash");
    } else {
      requestedHashes.add(item.transactionHash);
    }
  }

  const verifiedTransactions = [];
  const transactionMap = transactions instanceof Map
    ? transactions
    : new Map(Object.entries(transactions ?? {}));
  const context = {
    moduleAddress,
    actors,
    startedAt,
    endedAt,
  };
  for (const scenario of REQUIRED_CANARY_TRANSACTIONS) {
    const hash = requestedByScenario.get(scenario);
    if (hash == null) {
      violations.push(`run.transactions is missing scenario ${scenario}`);
      continue;
    }
    const verified = verifyTransaction(
      violations,
      scenario,
      hash,
      transactionMap.get(hash),
      context,
    );
    if (verified) verifiedTransactions.push(verified);
  }

  const checks = Object.fromEntries(
    REQUIRED_CANARY_CHECKS.map((name) => [name, true]),
  );
  const evidence = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    network: "devnet",
    chainId: "243",
    gitCommit: run?.gitCommit,
    moduleAddress,
    controllerAddress,
    sourceBundleSha256,
    auditManifestSha256: run?.bindings?.auditManifestSha256,
    auditAttestationSha256: run?.bindings?.auditAttestationSha256,
    findingsRegisterSha256: run?.bindings?.findingsRegisterSha256,
    canaryConfigSha256,
    runPreparedAt: run?.preparedAt,
    startedAt: run?.startedAt,
    endedAt: run?.endedAt,
    actors: actorList,
    creationEnabledAtEnd: creationEnabled,
    adapterAuthorizedAtEnd: adapterAuthorized,
    verifiedTransactions: violations.length === 0,
    checks,
    observations: run?.observations,
    transactions: verifiedTransactions,
    passed: violations.length === 0,
    violations,
  };

  let gasReport = null;
  if (violations.length === 0) {
    const byScenario = new Map(
      verifiedTransactions.map((transaction) => [
        transaction.scenario,
        transaction,
      ]),
    );
    const gasScenarioMap = {
      create_meme: "create_meme",
      curve_buy: "curve_buy",
      curve_sell: "curve_sell",
      automatic_graduation: "automatic_graduation",
      permissionless_graduation: "permissionless_graduation",
      clob_ioc_fill: "post_graduation_clob_ioc",
    };
    try {
      gasReport = buildGasReport({
        network: "devnet",
        chainId: "243",
        moduleAddress,
        templateId: String(canaryConfig.templateId),
        sourceBundleSha256,
        canaryConfigSha256,
        initialGraduationOrders: String(
          BigInt(canaryConfig.graduation.orderCountPerSide) * 2n,
        ),
      }, Object.entries(gasScenarioMap).map(([sourceScenario, gasScenario]) => {
        const transaction = byScenario.get(sourceScenario);
        return {
          scenario: gasScenario,
          function: transaction.function,
          transactionHash: transaction.transactionHash,
          gasUsed: transaction.gasUsed,
          maxGasAmount: transaction.maxGasAmount,
        };
      }));
    } catch (error) {
      evidence.passed = false;
      evidence.violations.push(error.message);
    }
  }

  return { evidence, gasReport };
}

export function assertMemeV2DevnetCanaryEvidence(input) {
  const report = buildMemeV2DevnetCanaryEvidence(input);
  if (!report.evidence.passed) {
    throw new Error(
      `Meme V2 Devnet evidence failed: ${report.evidence.violations.join("; ")}`,
    );
  }
  return report;
}
