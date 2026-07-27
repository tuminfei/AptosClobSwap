export const MEME_V2_THREAT_MODEL_ID = "meme-v2-threat-model-v1";

export const REQUIRED_THREAT_DOMAINS = Object.freeze([
  "mint-capability",
  "transfer-capability",
  "burn-capability",
  "controller-signer",
  "adapter-authorization",
  "curve-rounding",
  "reserve-accounting",
  "graduation-atomicity",
  "admin-governance",
  "permissionless-keeper",
  "package-upgrade",
  "slippage-deadline",
  "indexer-consistency",
]);

export const REQUIRED_SECURITY_PROPERTIES = Object.freeze(
  Array.from({ length: 13 }, (_, index) =>
    `SP-${String(index + 1).padStart(2, "0")}`),
);

const REQUIRED_ASSETS = Object.freeze([
  "ASSET-SUPPLY",
  "ASSET-HOLDER-BALANCES",
  "ASSET-CURVE-RESERVE",
  "ASSET-FEE-BALANCES",
  "ASSET-CLOB-COLLATERAL",
  "ASSET-CONTROLLER",
  "ASSET-LAUNCH-SIGNER",
  "ASSET-LIFECYCLE",
  "ASSET-INDEX",
]);

const REQUIRED_ACTORS = Object.freeze([
  "ACTOR-TRADER",
  "ACTOR-CREATOR",
  "ACTOR-KEEPER",
  "ACTOR-PACKAGE-ADMIN",
  "ACTOR-CLOB-ADMIN",
  "ACTOR-PACKAGE-CALLER",
  "ACTOR-INDEXER",
  "ACTOR-MEV",
]);

const REQUIRED_BOUNDARIES = Object.freeze([
  "TB-ENTRY",
  "TB-FA-CAPABILITY",
  "TB-ADAPTER",
  "TB-ASSET-CUSTODY",
  "TB-GOVERNANCE",
  "TB-INDEXER",
  "TB-PACKAGE-UPGRADE",
]);

const RISK_RATINGS = Object.freeze(["low", "medium", "high", "critical"]);
const CONTROL_TYPES = Object.freeze(["onchain", "test", "operational", "review"]);

function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function requireValue(violations, condition, message) {
  if (!condition) violations.push(message);
}

function requireText(violations, value, path) {
  requireValue(
    violations,
    typeof value === "string" && value.trim() !== "",
    `${path} must be a non-empty string`,
  );
}

function collectIds(violations, values, path) {
  if (!Array.isArray(values)) {
    violations.push(`${path} must be an array`);
    return new Set();
  }
  const ids = new Set();
  for (let index = 0; index < values.length; index += 1) {
    const id = values[index]?.id;
    requireText(violations, id, `${path}[${index}].id`);
    if (typeof id !== "string" || id.trim() === "") continue;
    if (ids.has(id)) violations.push(`${path} contains duplicate id ${id}`);
    ids.add(id);
  }
  return ids;
}

function requireKnownReferences(violations, values, known, path) {
  if (!Array.isArray(values) || values.length === 0) {
    violations.push(`${path} must be a non-empty array`);
    return;
  }
  const unique = new Set();
  for (const value of values) {
    if (typeof value !== "string" || !known.has(value)) {
      violations.push(`${path} references unknown id ${String(value)}`);
    }
    if (unique.has(value)) violations.push(`${path} contains duplicate id ${value}`);
    unique.add(value);
  }
}

function riskRating(likelihood, impact) {
  const score = likelihood * impact;
  if (score >= 16) return "critical";
  if (score >= 10) return "high";
  if (score >= 5) return "medium";
  return "low";
}

function validateRisk(violations, risk, path) {
  if (!isObject(risk)) {
    violations.push(`${path} must be an object`);
    return null;
  }
  const { likelihood, impact, rating } = risk;
  requireValue(
    violations,
    Number.isInteger(likelihood) && likelihood >= 1 && likelihood <= 5,
    `${path}.likelihood must be an integer from 1 to 5`,
  );
  requireValue(
    violations,
    Number.isInteger(impact) && impact >= 1 && impact <= 5,
    `${path}.impact must be an integer from 1 to 5`,
  );
  requireValue(
    violations,
    RISK_RATINGS.includes(rating),
    `${path}.rating must be one of ${RISK_RATINGS.join(", ")}`,
  );
  if (
    Number.isInteger(likelihood)
    && likelihood >= 1
    && likelihood <= 5
    && Number.isInteger(impact)
    && impact >= 1
    && impact <= 5
  ) {
    const expected = riskRating(likelihood, impact);
    requireValue(
      violations,
      rating === expected,
      `${path}.rating must equal derived rating ${expected}`,
    );
    return expected;
  }
  return null;
}

function validateControls(violations, controls, path, inherentRating) {
  if (!Array.isArray(controls) || controls.length < 2) {
    violations.push(`${path} must contain at least two controls`);
    return;
  }
  const types = new Set();
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    if (!isObject(control)) {
      violations.push(`${path}[${index}] must be an object`);
      continue;
    }
    requireValue(
      violations,
      CONTROL_TYPES.includes(control.type),
      `${path}[${index}].type must be one of ${CONTROL_TYPES.join(", ")}`,
    );
    requireText(violations, control.reference, `${path}[${index}].reference`);
    requireText(violations, control.description, `${path}[${index}].description`);
    types.add(control.type);
  }
  requireValue(violations, types.has("test"), `${path} must include a test control`);
  if (inherentRating === "high" || inherentRating === "critical") {
    requireValue(
      violations,
      types.has("onchain"),
      `${path} for a ${inherentRating} threat must include an onchain control`,
    );
  }
}

export function inspectMemeV2ThreatModel(model) {
  const violations = [];
  if (!isObject(model)) {
    return {
      pass: false,
      modelId: null,
      threatCount: 0,
      violations: ["threat model must be a JSON object"],
    };
  }
  requireValue(violations, model.schemaVersion === 1, "schemaVersion must equal 1");
  requireValue(
    violations,
    model.modelId === MEME_V2_THREAT_MODEL_ID,
    `modelId must equal ${MEME_V2_THREAT_MODEL_ID}`,
  );
  requireValue(
    violations,
    model.status === "internal-review-complete",
    "status must equal internal-review-complete",
  );
  requireValue(
    violations,
    model.review?.externalReviewRequired === true,
    "review.externalReviewRequired must equal true",
  );
  requireValue(
    violations,
    model.review?.independentAuditComplete === false,
    "review.independentAuditComplete must equal false until MV2-904 is complete",
  );
  requireValue(
    violations,
    model.review?.productionApproved === false,
    "review.productionApproved must equal false",
  );

  const assetIds = collectIds(violations, model.assets, "assets");
  const actorIds = collectIds(violations, model.actors, "actors");
  const boundaryIds = collectIds(violations, model.trustBoundaries, "trustBoundaries");
  const propertyIds = collectIds(
    violations,
    model.securityProperties,
    "securityProperties",
  );
  const threatIds = collectIds(violations, model.threats, "threats");

  for (const id of REQUIRED_ASSETS) {
    requireValue(violations, assetIds.has(id), `assets is missing required id ${id}`);
  }
  for (const id of REQUIRED_ACTORS) {
    requireValue(violations, actorIds.has(id), `actors is missing required id ${id}`);
  }
  for (const id of REQUIRED_BOUNDARIES) {
    requireValue(
      violations,
      boundaryIds.has(id),
      `trustBoundaries is missing required id ${id}`,
    );
  }
  for (const id of REQUIRED_SECURITY_PROPERTIES) {
    requireValue(
      violations,
      propertyIds.has(id),
      `securityProperties is missing required id ${id}`,
    );
  }

  const coveredDomains = new Set();
  const coveredProperties = new Set();
  let highestResidualRisk = "low";
  for (let index = 0; index < (model.threats ?? []).length; index += 1) {
    const threat = model.threats[index];
    const path = `threats[${index}]`;
    if (!isObject(threat)) {
      violations.push(`${path} must be an object`);
      continue;
    }
    requireValue(
      violations,
      REQUIRED_THREAT_DOMAINS.includes(threat.domain),
      `${path}.domain must be a required threat domain`,
    );
    coveredDomains.add(threat.domain);
    requireText(violations, threat.title, `${path}.title`);
    requireText(violations, threat.attack, `${path}.attack`);
    requireText(violations, threat.impact, `${path}.impact`);
    requireText(violations, threat.residualRisk, `${path}.residualRisk`);
    requireText(violations, threat.owner, `${path}.owner`);
    requireValue(
      violations,
      threat.disposition === "mitigated",
      `${path}.disposition must equal mitigated`,
    );
    requireKnownReferences(violations, threat.assets, assetIds, `${path}.assets`);
    requireKnownReferences(violations, threat.actors, actorIds, `${path}.actors`);
    requireKnownReferences(
      violations,
      threat.boundaries,
      boundaryIds,
      `${path}.boundaries`,
    );
    requireKnownReferences(
      violations,
      threat.securityProperties,
      propertyIds,
      `${path}.securityProperties`,
    );
    for (const property of threat.securityProperties ?? []) {
      coveredProperties.add(property);
    }
    const inherentRating = validateRisk(
      violations,
      threat.inherentRisk,
      `${path}.inherentRisk`,
    );
    const residualRating = validateRisk(
      violations,
      threat.residual,
      `${path}.residual`,
    );
    validateControls(violations, threat.controls, `${path}.controls`, inherentRating);
    if (residualRating === "critical" || residualRating === "high") {
      violations.push(`${path} retains an unaccepted ${residualRating} residual risk`);
    }
    if (
      RISK_RATINGS.indexOf(residualRating) > RISK_RATINGS.indexOf(highestResidualRisk)
    ) {
      highestResidualRisk = residualRating;
    }
  }

  for (const domain of REQUIRED_THREAT_DOMAINS) {
    requireValue(
      violations,
      coveredDomains.has(domain),
      `threats do not cover required domain ${domain}`,
    );
  }
  for (const property of REQUIRED_SECURITY_PROPERTIES) {
    requireValue(
      violations,
      coveredProperties.has(property),
      `no threat maps to security property ${property}`,
    );
  }
  requireValue(violations, threatIds.size >= 13, "threats must contain at least 13 entries");

  return {
    pass: violations.length === 0,
    modelId: model.modelId ?? null,
    threatCount: threatIds.size,
    coveredDomains: [...coveredDomains].sort(),
    coveredSecurityProperties: [...coveredProperties].sort(),
    highestResidualRisk,
    externalReviewRequired: model.review?.externalReviewRequired === true,
    violations,
  };
}

export function assertMemeV2ThreatModel(model) {
  const report = inspectMemeV2ThreatModel(model);
  if (!report.pass) {
    throw new Error(
      `Meme V2 threat model failed: ${report.violations.join("; ")}`,
    );
  }
  return report;
}
