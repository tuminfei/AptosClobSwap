export const REQUIRED_GAS_SCENARIOS = Object.freeze([
  "create_meme",
  "curve_buy",
  "curve_sell",
  "automatic_graduation",
  "permissionless_graduation",
  "post_graduation_clob_ioc",
]);

function decimal(value, field) {
  const normalized = String(value ?? "");
  if (!/^(0|[1-9][0-9]*)$/.test(normalized)) {
    throw new Error(`${field} must be a non-negative decimal string`);
  }
  return BigInt(normalized);
}

export function buildGasReport(context, records) {
  const byScenario = new Map();
  for (const record of records) {
    if (!REQUIRED_GAS_SCENARIOS.includes(record.scenario)) continue;
    if (byScenario.has(record.scenario)) {
      throw new Error(`duplicate Gas record for ${record.scenario}`);
    }
    const gasUsed = decimal(record.gasUsed, `${record.scenario}.gasUsed`);
    const maxGasAmount = decimal(
      record.maxGasAmount,
      `${record.scenario}.maxGasAmount`,
    );
    if (maxGasAmount === 0n || gasUsed > maxGasAmount) {
      throw new Error(`${record.scenario} exceeded its configured Gas ceiling`);
    }
    const headroomBps = (maxGasAmount - gasUsed) * 10_000n / maxGasAmount;
    byScenario.set(record.scenario, {
      ...record,
      gasUsed: gasUsed.toString(),
      maxGasAmount: maxGasAmount.toString(),
      headroomBps: headroomBps.toString(),
    });
  }

  const missing = REQUIRED_GAS_SCENARIOS.filter(
    (scenario) => !byScenario.has(scenario),
  );
  if (missing.length > 0) {
    throw new Error(`missing required Gas scenarios: ${missing.join(", ")}`);
  }
  const automatic = byScenario.get("automatic_graduation");
  if (BigInt(automatic.headroomBps) < 3_000n) {
    throw new Error(
      `automatic graduation Gas headroom is ${automatic.headroomBps} bps; at least 3000 bps is required`,
    );
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    ...context,
    requirements: {
      automaticGraduationMinimumHeadroomBps: "3000",
      initialGraduationOrders: String(context.initialGraduationOrders ?? "8"),
    },
    transactions: REQUIRED_GAS_SCENARIOS.map(
      (scenario) => byScenario.get(scenario),
    ),
  };
}
