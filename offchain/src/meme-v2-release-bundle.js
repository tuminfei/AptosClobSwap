import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const SENSITIVE_KEY = /(^|_)(api_?key|bearer|mnemonic|private_?key|secret|seed_?phrase)($|_)/i;

export const MEME_V2_RELEASE_ARTIFACTS = Object.freeze([
  {
    id: "releaseRecord",
    destination: "release-record.json",
    sources: ["docs/templates/meme-v2-release-record.json"],
  },
  {
    id: "auditManifest",
    destination: "meme-v2-security-manifest.json",
    sources: [".audit/meme-v2-security-manifest.json"],
  },
  {
    id: "auditAttestation",
    destination: "meme-v2-audit-attestation.json",
    sources: ["docs/templates/meme-v2-audit-attestation.json"],
  },
  {
    id: "auditFindings",
    destination: "meme-v2-audit-findings.json",
    sources: ["docs/templates/meme-v2-audit-findings.json"],
  },
  {
    id: "canaryConfig",
    destination: "meme-v2.devnet-canary.json",
    sources: ["config/meme-v2.devnet-canary.json"],
  },
  {
    id: "canaryDeployment",
    destination: "meme-v2-deployment.json",
    sources: [".devnet/meme-v2-deployment.json"],
  },
  {
    id: "canaryEvidence",
    destination: "meme-v2-devnet-canary-evidence.json",
    sources: [
      ".devnet/meme-v2-devnet-canary-evidence.json",
      "docs/templates/meme-v2-devnet-canary-evidence.json",
    ],
  },
  {
    id: "recoveryEvidence",
    destination: "meme-v2-devnet-recovery-evidence.json",
    sources: [
      ".devnet/meme-v2-devnet-recovery-evidence.json",
      "docs/templates/meme-v2-devnet-recovery-evidence.json",
    ],
  },
  {
    id: "gasReport",
    destination: "meme-v2-devnet-gas-report.json",
    sources: [
      ".devnet/meme-v2-devnet-gas-report.json",
      "docs/templates/meme-v2-devnet-gas-report.json",
    ],
  },
]);

function sensitivePaths(value, currentPath = "$") {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      sensitivePaths(item, `${currentPath}[${index}]`));
  }
  if (value == null || typeof value !== "object") return [];
  const findings = [];
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${currentPath}.${key}`;
    if (SENSITIVE_KEY.test(key)) findings.push(childPath);
    findings.push(...sensitivePaths(child, childPath));
  }
  return findings;
}

async function loadSafeJson(filePath) {
  const bytes = await readFile(filePath);
  const value = JSON.parse(bytes.toString("utf8"));
  const findings = sensitivePaths(value);
  if (findings.length > 0) {
    throw new Error(
      `release artifact contains sensitive JSON keys: ${findings.join(", ")}`,
    );
  }
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function selectSource(projectDir, candidates) {
  for (const relativePath of candidates) {
    const absolutePath = path.resolve(projectDir, relativePath);
    try {
      return {
        relativePath,
        absolutePath,
        ...await loadSafeJson(absolutePath),
      };
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return null;
}

async function installArtifact(releaseDir, artifact, source) {
  const destinationPath = path.join(releaseDir, artifact.destination);
  try {
    await writeFile(destinationPath, source.bytes, { flag: "wx", mode: 0o600 });
    return {
      id: artifact.id,
      status: "created",
      source: source.relativePath,
      destination: artifact.destination,
      sha256: source.sha256,
    };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const existing = await loadSafeJson(destinationPath);
    return {
      id: artifact.id,
      status: existing.sha256 === source.sha256 ? "unchanged" : "preserved",
      source: source.relativePath,
      destination: artifact.destination,
      sha256: existing.sha256,
    };
  }
}

export async function prepareMemeV2ReleaseBundle({
  projectDir,
  releaseDir = path.join(projectDir, ".release"),
}) {
  const resolvedProjectDir = path.resolve(projectDir);
  const resolvedReleaseDir = path.resolve(releaseDir);
  await mkdir(resolvedReleaseDir, { recursive: true, mode: 0o700 });

  const results = [];
  for (const artifact of MEME_V2_RELEASE_ARTIFACTS) {
    const source = await selectSource(resolvedProjectDir, artifact.sources);
    if (source == null) {
      results.push({
        id: artifact.id,
        status: "missing-source",
        source: artifact.sources[0],
        destination: artifact.destination,
        sha256: null,
      });
      continue;
    }
    results.push(await installArtifact(resolvedReleaseDir, artifact, source));
  }

  return {
    schemaVersion: 1,
    projectDir: resolvedProjectDir,
    releaseDir: resolvedReleaseDir,
    complete: results.every((result) => result.status !== "missing-source"),
    summary: {
      created: results.filter((result) => result.status === "created").length,
      unchanged: results.filter((result) => result.status === "unchanged").length,
      preserved: results.filter((result) => result.status === "preserved").length,
      missingSource: results.filter((result) => result.status === "missing-source").length,
    },
    artifacts: results,
  };
}
