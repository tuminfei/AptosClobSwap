export const MEME_V2_LOCAL_READINESS_GATES = Object.freeze([
  "economics",
  "threatModel",
  "canaryConfig",
  "devnetTarget",
  "localnetGas",
  "localnetRecovery",
  "auditManifest",
  "auditHandoff",
]);

export const MEME_V2_EXTERNAL_READINESS_GATES = Object.freeze([
  "auditAttestation",
  "auditFindings",
  "canaryDeployment",
  "canaryEvidence",
  "recoveryEvidence",
  "devnetGas",
  "releaseRecord",
]);

export function containsMemeV2Placeholder(value) {
  if (typeof value === "string") {
    return value.trim() === ""
      || /(PENDING|TODO|TBD|REPLACE(?:_ME)?)/i.test(value);
  }
  if (Array.isArray(value)) return value.some(containsMemeV2Placeholder);
  if (value && typeof value === "object") {
    return Object.values(value).some(containsMemeV2Placeholder);
  }
  return false;
}

function normalizeGateResults(expected, provided, kind) {
  return expected.map((id) => {
    const result = provided?.[id];
    if (result == null || typeof result !== "object") {
      return {
        id,
        ready: false,
        detail: `${kind} gate result is missing`,
      };
    }
    return {
      id,
      ready: result.ready === true,
      detail: String(result.detail ?? ""),
      path: result.path == null ? null : String(result.path),
    };
  });
}

export function buildMemeV2ReadinessReport({
  localGates,
  externalGates,
}) {
  const local = normalizeGateResults(
    MEME_V2_LOCAL_READINESS_GATES,
    localGates,
    "local",
  );
  const external = normalizeGateResults(
    MEME_V2_EXTERNAL_READINESS_GATES,
    externalGates,
    "external",
  );
  const localReady = local.filter((gate) => gate.ready).length;
  const externalReady = external.filter((gate) => gate.ready).length;
  const implementationReady = localReady === local.length;
  const evidenceCollected = externalReady === external.length;
  const state = !implementationReady
    ? "implementation-blocked"
    : !evidenceCollected
      ? "external-evidence-blocked"
      : "final-acceptance-ready";
  const blockers = [...local, ...external]
    .filter((gate) => !gate.ready)
    .map((gate) => ({
      id: gate.id,
      detail: gate.detail,
      path: gate.path,
    }));

  return {
    state,
    implementationReady,
    evidenceCollected,
    readyForFinalAcceptance: implementationReady && evidenceCollected,
    summary: {
      localReady,
      localTotal: local.length,
      externalReady,
      externalTotal: external.length,
    },
    local,
    external,
    blockers,
  };
}
