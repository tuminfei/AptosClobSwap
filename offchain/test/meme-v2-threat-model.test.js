import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertMemeV2ThreatModel,
  inspectMemeV2ThreatModel,
  REQUIRED_SECURITY_PROPERTIES,
  REQUIRED_THREAT_DOMAINS,
} from "../src/meme-v2-threat-model.js";

const modelPath = fileURLToPath(new URL(
  "../../docs/evidence/meme-v2-threat-model-v1.json",
  import.meta.url,
));

function model() {
  return JSON.parse(readFileSync(modelPath, "utf8"));
}

test("accepts the complete internally reviewed threat model", () => {
  const report = assertMemeV2ThreatModel(model());
  assert.equal(report.pass, true);
  assert.equal(report.threatCount, 13);
  assert.deepEqual(report.coveredDomains, [...REQUIRED_THREAT_DOMAINS].sort());
  assert.deepEqual(
    report.coveredSecurityProperties,
    [...REQUIRED_SECURITY_PROPERTIES],
  );
  assert.equal(report.highestResidualRisk, "medium");
  assert.equal(report.externalReviewRequired, true);
});

test("rejects a missing threat domain and unmapped security property", () => {
  const candidate = model();
  candidate.threats = candidate.threats.filter(
    ({ domain }) => domain !== "burn-capability",
  );
  const report = inspectMemeV2ThreatModel(candidate);
  assert.equal(report.pass, false);
  assert.match(
    report.violations.join("\n"),
    /required domain burn-capability/,
  );
  assert.match(report.violations.join("\n"), /security property SP-04/);
});

test("requires high-risk threats to retain on-chain and test controls", () => {
  const candidate = model();
  candidate.threats[0].controls = candidate.threats[0].controls.filter(
    ({ type }) => type === "review",
  );
  candidate.threats[0].inherentRisk.rating = "low";
  const report = inspectMemeV2ThreatModel(candidate);
  assert.equal(report.pass, false);
  assert.match(report.violations.join("\n"), /derived rating high/);
  assert.match(report.violations.join("\n"), /at least two controls/);
});

test("rejects unknown references, elevated residual risk, and false review claims", () => {
  const candidate = model();
  candidate.review.independentAuditComplete = true;
  candidate.threats[0].assets = ["ASSET-UNKNOWN"];
  candidate.threats[0].residual = {
    likelihood: 3,
    impact: 5,
    rating: "high",
  };
  const report = inspectMemeV2ThreatModel(candidate);
  assert.equal(report.pass, false);
  assert.match(report.violations.join("\n"), /independentAuditComplete/);
  assert.match(report.violations.join("\n"), /ASSET-UNKNOWN/);
  assert.match(report.violations.join("\n"), /unaccepted high residual risk/);
});
