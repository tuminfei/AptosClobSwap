import { createHash } from "node:crypto";
import {
  inspectDependencyModules,
  REQUIRED_MODULES,
} from "./network-deps.js";

export const REQUIRED_CLOB_MODULES = Object.freeze([
  "swap_clearinghouse",
  "swap_events",
  "swap_market_registry",
  "swap_math",
  "swap_router",
  "swap_vault",
  "token_factory",
]);

export const MEME_V2_MODULES = Object.freeze([
  "meme_config",
  "meme_curve_math",
  "meme_events",
  "meme_graduation_math",
  "meme_launchpad",
  "meme_market_adapter",
  "meme_registry",
  "meme_status",
]);

const POLICY_NAMES = Object.freeze({
  0: "arbitrary",
  1: "compatible",
  2: "immutable",
});

function canonicalAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(address)) return null;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value != null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function hashAbi(abi) {
  return sha256(JSON.stringify(canonicalValue(abi)));
}

function hashBytecode(bytecode) {
  if (typeof bytecode !== "string" || !/^0x(?:[0-9a-fA-F]{2})*$/.test(bytecode)) {
    return null;
  }
  return sha256(Buffer.from(bytecode.slice(2), "hex"));
}

function decimal(value) {
  const text = String(value ?? "");
  return /^(0|[1-9][0-9]*)$/.test(text) ? text : null;
}

function timestampIso(microseconds) {
  const value = decimal(microseconds);
  if (value == null) return null;
  const milliseconds = BigInt(value) / 1_000n;
  if (milliseconds > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const date = new Date(Number(milliseconds));
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function moduleMap(modules) {
  return new Map(
    (Array.isArray(modules) ? modules : [])
      .filter((module) => typeof module?.abi?.name === "string")
      .map((module) => [module.abi.name, module]),
  );
}

function functionContract(entry) {
  return {
    name: entry.name,
    visibility: entry.visibility,
    isEntry: Boolean(entry.is_entry),
    genericTypeParams: entry.generic_type_params ?? [],
    params: entry.params ?? [],
    return: entry.return ?? [],
  };
}

function dependencyEvidence(address, requirements, modules) {
  const published = moduleMap(modules);
  return {
    address,
    modules: Object.entries(requirements).map(([name, requiredFunctions]) => {
      const module = published.get(name);
      const exposed = new Map(
        (module?.abi?.exposed_functions ?? []).map((entry) => [entry.name, entry]),
      );
      return {
        name,
        present: module != null,
        reportedAddress: canonicalAddress(module?.abi?.address),
        bytecodeSha256: module == null ? null : hashBytecode(module.bytecode),
        abiSha256: module == null ? null : hashAbi(module.abi),
        requiredFunctions: requiredFunctions.map((functionName) => {
          const entry = exposed.get(functionName);
          return entry == null
            ? { name: functionName, present: false, contract: null }
            : {
                name: functionName,
                present: true,
                contract: functionContract(entry),
              };
        }),
      };
    }),
  };
}

function check(checks, violations, name, pass, detail) {
  checks.push({ name, pass, detail });
  if (!pass) violations.push(`${name}: ${detail}`);
}

export function buildMemeV2DevnetTargetEvidence({
  deployment,
  deploymentBytes,
  endpoint,
  ledger,
  packageRegistry,
  targetModules,
  dependencyModulesByAddress,
}) {
  const checks = [];
  const violations = [];
  const moduleAddress = canonicalAddress(deployment?.moduleAddress);
  const chainId = Number(ledger?.chain_id);
  const ledgerVersion = decimal(ledger?.ledger_version);
  const ledgerTimestamp = decimal(ledger?.ledger_timestamp);
  const deploymentChainId = Number(deployment?.chainId);

  check(
    checks,
    violations,
    "deployment network is Devnet",
    deployment?.network === "devnet",
    `expected devnet, received ${String(deployment?.network)}`,
  );
  check(
    checks,
    violations,
    "deployment module address is valid",
    moduleAddress != null,
    `invalid module address ${String(deployment?.moduleAddress)}`,
  );
  check(
    checks,
    violations,
    "ledger chain ID is valid",
    Number.isInteger(chainId) && chainId > 0 && chainId <= 255,
    `invalid chain ID ${String(ledger?.chain_id)}`,
  );
  check(
    checks,
    violations,
    "deployment chain ID matches live ledger",
    Number.isInteger(deploymentChainId) && deploymentChainId === chainId,
    `deployment=${String(deployment?.chainId)} ledger=${String(ledger?.chain_id)}`,
  );
  check(
    checks,
    violations,
    "ledger version is valid",
    ledgerVersion != null,
    `invalid ledger version ${String(ledger?.ledger_version)}`,
  );
  check(
    checks,
    violations,
    "ledger timestamp is valid",
    ledgerTimestamp != null && timestampIso(ledgerTimestamp) != null,
    `invalid ledger timestamp ${String(ledger?.ledger_timestamp)}`,
  );

  const packages = packageRegistry?.data?.packages;
  const targetPackage = Array.isArray(packages)
    ? packages.find((entry) => entry?.name === "AptosClobSwap")
    : null;
  check(
    checks,
    violations,
    "AptosClobSwap PackageRegistry entry exists",
    targetPackage != null,
    "PackageRegistry does not contain AptosClobSwap",
  );

  const policyCode = Number(targetPackage?.upgrade_policy?.policy);
  const policyName = POLICY_NAMES[policyCode] ?? "unknown";
  check(
    checks,
    violations,
    "target package uses compatible upgrade policy",
    policyCode === 1,
    `expected compatible policy 1, received ${String(
      targetPackage?.upgrade_policy?.policy,
    )} (${policyName})`,
  );
  const upgradeNumber = decimal(targetPackage?.upgrade_number);
  check(
    checks,
    violations,
    "target package upgrade number is valid",
    upgradeNumber != null,
    `invalid upgrade number ${String(targetPackage?.upgrade_number)}`,
  );
  check(
    checks,
    violations,
    "target package source digest is present",
    typeof targetPackage?.source_digest === "string"
      && /^[0-9a-fA-F]{64}$/.test(targetPackage.source_digest),
    "source digest must be a 64-character hexadecimal value",
  );

  const published = moduleMap(targetModules);
  const registryModuleNames = new Set(
    (targetPackage?.modules ?? []).map((module) => module?.name),
  );
  for (const name of REQUIRED_CLOB_MODULES) {
    check(
      checks,
      violations,
      `required CLOB module ${name} is published`,
      published.has(name),
      `${name} is missing from account modules`,
    );
    check(
      checks,
      violations,
      `required CLOB module ${name} belongs to AptosClobSwap`,
      registryModuleNames.has(name),
      `${name} is missing from PackageRegistry metadata`,
    );
  }

  const dependencyReport = inspectDependencyModules(dependencyModulesByAddress);
  check(
    checks,
    violations,
    "0x5 and 0x7 required ABI functions are compatible",
    dependencyReport.compatible,
    dependencyReport.compatible
      ? "all required modules and functions are present"
      : dependencyReport.addresses
        .flatMap(({ address, modules }) => modules
          .filter(({ present, missingFunctions }) =>
            !present || missingFunctions.length > 0)
          .map(({ name, present, missingFunctions }) =>
            `${address}::${name} ${
              present ? `missing ${missingFunctions.join(",")}` : "missing module"
            }`))
        .join("; "),
  );

  const dependencyAbis = Object.entries(REQUIRED_MODULES).map(
    ([address, requirements]) =>
      dependencyEvidence(
        address,
        requirements,
        dependencyModulesByAddress[address],
      ),
  );
  for (const address of dependencyAbis) {
    for (const module of address.modules) {
      check(
        checks,
        violations,
        `${address.address}::${module.name} bytecode and ABI hashes are valid`,
        module.present
          && module.reportedAddress === canonicalAddress(address.address)
          && /^[0-9a-f]{64}$/.test(module.bytecodeSha256 ?? "")
          && /^[0-9a-f]{64}$/.test(module.abiSha256 ?? ""),
        "module address, bytecode, or ABI hash is invalid",
      );
    }
  }

  const targetModuleEvidence = [...published.values()]
    .map((module) => ({
      name: module.abi.name,
      bytecodeSha256: hashBytecode(module.bytecode),
      abiSha256: hashAbi(module.abi),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const publishedNames = new Set(targetModuleEvidence.map(({ name }) => name));
  const memeV2ModulesPresent = MEME_V2_MODULES.filter((name) =>
    publishedNames.has(name));
  for (const module of targetModuleEvidence) {
    check(
      checks,
      violations,
      `target module ${module.name} bytecode and ABI hashes are valid`,
      /^[0-9a-f]{64}$/.test(module.bytecodeSha256 ?? "")
        && /^[0-9a-f]{64}$/.test(module.abiSha256 ?? ""),
      "module bytecode or ABI hash is unavailable",
    );
  }

  return {
    schemaVersion: 1,
    evidenceType: "meme-v2-devnet-target-readiness",
    generatedAt: timestampIso(ledgerTimestamp),
    endpoint,
    network: "devnet",
    chainId: Number.isInteger(chainId) ? String(chainId) : null,
    ledgerVersion,
    ledgerTimestamp,
    deploymentConfigSha256: deploymentBytes == null
      ? null
      : sha256(deploymentBytes),
    target: {
      moduleAddress,
      packageName: targetPackage?.name ?? null,
      upgradePolicy: {
        code: Number.isInteger(policyCode) ? String(policyCode) : null,
        name: policyName,
      },
      upgradeNumber,
      sourceDigest: targetPackage?.source_digest ?? null,
      packageModules: [...registryModuleNames].filter(Boolean).sort(),
      publishedModules: targetModuleEvidence,
      requiredClobModules: [...REQUIRED_CLOB_MODULES],
      memeV2ModulesPresent,
      memeV2AlreadyPublished:
        memeV2ModulesPresent.length === MEME_V2_MODULES.length,
    },
    dependencies: dependencyAbis,
    checks,
    violations,
    passed: violations.length === 0,
  };
}

export function assertMemeV2DevnetTargetEvidence(input) {
  const evidence = buildMemeV2DevnetTargetEvidence(input);
  if (!evidence.passed) {
    throw new Error(
      `Meme V2 Devnet target readiness failed: ${evidence.violations.join("; ")}`,
    );
  }
  return evidence;
}
