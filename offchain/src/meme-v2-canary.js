export const MEME_V2_CANARY_POLICY = Object.freeze({
  name: "devnet-canary-v1",
  templateId: { min: 9_000n, max: 9_999n },
  launch: {
    fixedSupply: { min: 1n, max: 1_000_000_000_000n },
    decimals: { min: 0n, max: 8n },
    virtualAptReserve: { min: 1n, max: 100_000_000n },
    graduationAptThreshold: { min: 1n, max: 10_000_000n },
    curveFeeBps: { min: 0n, max: 300n },
    creatorFeeShareBps: { min: 0n, max: 5_000n },
  },
  graduation: {
    priceScale: { min: 1n, max: 1_000_000_000_000n },
    sizeScale: { min: 1n, max: 1_000_000_000_000n },
    tickSize: { min: 1n, max: 100_000_000n },
    lotSize: { min: 1n, max: 100_000_000n },
    takerFeeBps: { min: 0n, max: 100n },
    liquidityBps: { min: 5_000n, max: 8_000n },
    orderStepBps: { min: 1n, max: 500n },
    orderCountPerSide: { min: 1n, max: 2n },
  },
});

function decimal(value, path, violations) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    violations.push(`${path} must be a decimal string`);
    return null;
  }
  const number = BigInt(value);
  if (number > 18_446_744_073_709_551_615n) {
    violations.push(`${path} exceeds u64`);
    return null;
  }
  return number;
}

function bounded(value, path, bounds, violations) {
  const number = decimal(value, path, violations);
  if (number == null) return null;
  if (number < bounds.min || number > bounds.max) {
    violations.push(
      `${path} must be between ${bounds.min} and ${bounds.max}`,
    );
  }
  return number;
}

export function inspectMemeV2CanaryConfig(config) {
  const violations = [];
  if (config == null || typeof config !== "object" || Array.isArray(config)) {
    return {
      policy: MEME_V2_CANARY_POLICY.name,
      pass: false,
      violations: ["config must be a JSON object"],
    };
  }
  if (config.policy !== MEME_V2_CANARY_POLICY.name) {
    violations.push(
      `policy must equal ${MEME_V2_CANARY_POLICY.name}`,
    );
  }
  if (config.launch?.enabled !== true) {
    violations.push("launch.enabled must equal true");
  }

  const templateId = bounded(
    config.templateId,
    "templateId",
    MEME_V2_CANARY_POLICY.templateId,
    violations,
  );
  const launchValues = {};
  for (const [field, bounds] of Object.entries(
    MEME_V2_CANARY_POLICY.launch,
  )) {
    launchValues[field] = bounded(
      config.launch?.[field],
      `launch.${field}`,
      bounds,
      violations,
    );
  }
  const graduationValues = {};
  for (const [field, bounds] of Object.entries(
    MEME_V2_CANARY_POLICY.graduation,
  )) {
    graduationValues[field] = bounded(
      config.graduation?.[field],
      `graduation.${field}`,
      bounds,
      violations,
    );
  }

  const orderCount = graduationValues.orderCountPerSide;
  const orderStep = graduationValues.orderStepBps;
  if (
    orderCount != null
    && orderCount > 0n
    && orderStep != null
    && orderStep * orderCount >= 10_000n
  ) {
    violations.push(
      "graduation.orderStepBps * orderCountPerSide must be below 10000",
    );
  }
  if (
    launchValues.fixedSupply != null
    && graduationValues.lotSize != null
    && launchValues.fixedSupply < graduationValues.lotSize
  ) {
    violations.push("launch.fixedSupply must cover at least one graduation lot");
  }

  return {
    policy: MEME_V2_CANARY_POLICY.name,
    pass: violations.length === 0,
    templateId: templateId?.toString() ?? null,
    limits: {
      maximumRealAptExposureOctas:
        MEME_V2_CANARY_POLICY.launch.graduationAptThreshold.max.toString(),
      maximumInitialOrders:
        (MEME_V2_CANARY_POLICY.graduation.orderCountPerSide.max * 2n)
          .toString(),
    },
    violations,
  };
}

export function assertMemeV2CanaryConfig(config) {
  const report = inspectMemeV2CanaryConfig(config);
  if (!report.pass) {
    throw new Error(
      `Meme V2 Devnet canary policy failed: ${report.violations.join("; ")}`,
    );
  }
  return report;
}
