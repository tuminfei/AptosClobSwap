import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  MEME_V2_RELEASE_ARTIFACTS,
  prepareMemeV2ReleaseBundle,
} from "../src/meme-v2-release-bundle.js";

const projectDir = fileURLToPath(new URL("../..", import.meta.url));

async function writeJson(root, relativePath, value) {
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(value)}\n`);
}

async function prepareSources(root, { deployment = false } = {}) {
  for (const artifact of MEME_V2_RELEASE_ARTIFACTS) {
    const source = artifact.sources.at(-1);
    if (artifact.id === "canaryDeployment" && !deployment) continue;
    await writeJson(root, source, { artifact: artifact.id });
  }
}

test("creates an idempotent release workspace without overwriting review work", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-bundle-"));
  try {
    await prepareSources(directory);
    const first = await prepareMemeV2ReleaseBundle({ projectDir: directory });
    assert.equal(first.complete, false);
    assert.equal(first.summary.created, 8);
    assert.equal(first.summary.missingSource, 1);

    const second = await prepareMemeV2ReleaseBundle({ projectDir: directory });
    assert.equal(second.summary.created, 0);
    assert.equal(second.summary.unchanged, 8);

    const releaseRecord = path.join(directory, ".release/release-record.json");
    await writeFile(releaseRecord, '{"status":"reviewed"}\n');
    const third = await prepareMemeV2ReleaseBundle({ projectDir: directory });
    assert.equal(
      third.artifacts.find((artifact) => artifact.id === "releaseRecord").status,
      "preserved",
    );
    assert.deepEqual(JSON.parse(await readFile(releaseRecord, "utf8")), {
      status: "reviewed",
    });
    assert.equal((await stat(releaseRecord)).mode & 0o077, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("prefers generated Devnet evidence over a placeholder template", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-bundle-"));
  try {
    await prepareSources(directory, { deployment: true });
    await writeJson(
      directory,
      ".devnet/meme-v2-devnet-canary-evidence.json",
      { source: "verified-devnet" },
    );
    const report = await prepareMemeV2ReleaseBundle({ projectDir: directory });
    const artifact = report.artifacts.find((item) => item.id === "canaryEvidence");
    assert.equal(artifact.source, ".devnet/meme-v2-devnet-canary-evidence.json");
    assert.deepEqual(
      JSON.parse(await readFile(
        path.join(directory, ".release/meme-v2-devnet-canary-evidence.json"),
        "utf8",
      )),
      { source: "verified-devnet" },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects credential-bearing JSON from the release workspace", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-bundle-"));
  try {
    await prepareSources(directory);
    await writeJson(directory, "config/meme-v2.devnet-canary.json", {
      privateKey: "must-not-copy",
    });
    await assert.rejects(
      prepareMemeV2ReleaseBundle({ projectDir: directory }),
      /sensitive JSON keys: \$\.privateKey/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("canary evidence template requires restored Adapter authorization", async () => {
  const template = JSON.parse(await readFile(
    path.join(
      projectDir,
      "docs/templates/meme-v2-devnet-canary-evidence.json",
    ),
    "utf8",
  ));
  assert.equal(template.creationEnabledAtEnd, false);
  assert.equal(template.adapterAuthorizedAtEnd, true);
});
