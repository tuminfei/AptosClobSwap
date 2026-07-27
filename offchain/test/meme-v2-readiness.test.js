import assert from "node:assert/strict";
import test from "node:test";
import {
  MEME_V2_EXTERNAL_READINESS_GATES,
  MEME_V2_LOCAL_READINESS_GATES,
  buildMemeV2ReadinessReport,
  containsMemeV2Placeholder,
} from "../src/meme-v2-readiness.js";

function results(ids, ready = true) {
  return Object.fromEntries(ids.map((id) => [
    id,
    { ready, detail: `${id} result`, path: `${id}.json` },
  ]));
}

test("reports external evidence separately from complete local preparation", () => {
  const report = buildMemeV2ReadinessReport({
    localGates: results(MEME_V2_LOCAL_READINESS_GATES),
    externalGates: results(MEME_V2_EXTERNAL_READINESS_GATES, false),
  });

  assert.equal(report.state, "external-evidence-blocked");
  assert.equal(report.implementationReady, true);
  assert.equal(report.evidenceCollected, false);
  assert.equal(report.readyForFinalAcceptance, false);
  assert.equal(report.summary.localReady, MEME_V2_LOCAL_READINESS_GATES.length);
  assert.equal(report.blockers.length, MEME_V2_EXTERNAL_READINESS_GATES.length);
});

test("fails closed when a local gate result is missing", () => {
  const local = results(MEME_V2_LOCAL_READINESS_GATES);
  delete local.auditManifest;
  const report = buildMemeV2ReadinessReport({
    localGates: local,
    externalGates: results(MEME_V2_EXTERNAL_READINESS_GATES),
  });

  assert.equal(report.state, "implementation-blocked");
  assert.equal(report.readyForFinalAcceptance, false);
  assert.match(
    report.blockers.find((blocker) => blocker.id === "auditManifest").detail,
    /missing/,
  );
});

test("allows the authoritative final acceptance gate only after all inputs exist", () => {
  const report = buildMemeV2ReadinessReport({
    localGates: results(MEME_V2_LOCAL_READINESS_GATES),
    externalGates: results(MEME_V2_EXTERNAL_READINESS_GATES),
  });

  assert.equal(report.state, "final-acceptance-ready");
  assert.equal(report.readyForFinalAcceptance, true);
  assert.deepEqual(report.blockers, []);
});

test("detects prefixed placeholders without rejecting finalized hashes", () => {
  assert.equal(containsMemeV2Placeholder({ transactionHash: "0xPENDING" }), true);
  assert.equal(containsMemeV2Placeholder({ reviewer: "" }), true);
  assert.equal(
    containsMemeV2Placeholder({ transactionHash: `0x${"a".repeat(64)}` }),
    false,
  );
});
