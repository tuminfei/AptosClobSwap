import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  findMemeV2AuditHandoff,
  prepareMemeV2AuditHandoff,
  verifyMemeV2AuditHandoff,
} from "../src/meme-v2-audit-handoff.js";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function fixture() {
  const sourceFiles = [
    { path: "Move.toml", content: Buffer.from("[package]\nname = \"Audit\"\n") },
    {
      path: "sources/audit.move",
      content: Buffer.from("module audit::audit {}\n"),
    },
  ];
  const files = sourceFiles.map((file) => ({
    path: file.path,
    bytes: file.content.byteLength,
    sha256: sha256(file.content),
  }));
  const sourceBundleSha256 = sha256(
    files
      .map((file) => `${file.path}\0${file.sha256}\n`)
      .join(""),
  );
  const threatModelBytes = Buffer.from('{"model":"meme-v2"}\n');
  const manifest = {
    schemaVersion: 1,
    packageName: "AptosClobSwap",
    gitCommit: "a".repeat(40),
    scopeDirty: false,
    releaseEligible: true,
    threatModel: { modelSha256: sha256(threatModelBytes) },
    scope: {
      fileCount: files.length,
      sourceBundleSha256,
      files,
    },
  };
  const auditManifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  const supportingFiles = [
    {
      path: "evidence/meme-v2-security-manifest.json",
      role: "evidence",
      content: auditManifestBytes,
    },
    {
      path: "evidence/meme-v2-threat-model-v1.json",
      role: "evidence",
      content: threatModelBytes,
      expectedSha256: sha256(threatModelBytes),
    },
    {
      path: "guides/audit.md",
      role: "guide",
      content: Buffer.from("# Audit\n"),
    },
  ];
  return {
    auditManifestBytes,
    auditManifestSha256: sha256(auditManifestBytes),
    sourceFiles,
    supportingFiles,
    sourceBundleSha256,
  };
}

test("prepares and verifies an idempotent owner-only audit handoff", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "meme-v2-handoff-"));
  const directory = path.join(root, "snapshot");
  try {
    const input = fixture();
    const first = await prepareMemeV2AuditHandoff({
      outputDir: directory,
      ...input,
    });
    assert.equal(first.summary.created, 7);
    assert.equal(first.summary.unchanged, 0);
    assert.equal((await stat(directory)).mode & 0o077, 0);
    assert.equal(
      (await stat(path.join(directory, "source/Move.toml"))).mode & 0o777,
      0o444,
    );

    const second = await prepareMemeV2AuditHandoff({
      outputDir: directory,
      ...input,
    });
    assert.equal(second.summary.created, 0);
    assert.equal(second.summary.unchanged, 7);
    assert.equal(
      second.handoffManifestSha256,
      first.handoffManifestSha256,
    );

    const verified = await verifyMemeV2AuditHandoff({
      handoffDir: directory,
    });
    assert.equal(verified.pass, true);
    assert.equal(verified.sourceBundleSha256, input.sourceBundleSha256);
    assert.equal(verified.fileCount, 7);
    const discovered = await findMemeV2AuditHandoff({
      handoffRoot: root,
      sourceBundleSha256: input.sourceBundleSha256,
      auditManifestSha256: input.auditManifestSha256,
    });
    assert.equal(discovered.handoffDir, directory);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cross-checks top-level identity with embedded audit evidence", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-handoff-"));
  try {
    await prepareMemeV2AuditHandoff({
      outputDir: directory,
      ...fixture(),
    });
    const manifestPath = path.join(directory, "handoff-manifest.json");
    const checksumPath = path.join(directory, "handoff-manifest.sha256");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.auditManifestSha256 = "f".repeat(64);
    const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    await chmod(manifestPath, 0o644);
    await writeFile(manifestPath, bytes);
    await chmod(checksumPath, 0o644);
    await writeFile(
      checksumPath,
      `${sha256(bytes)}  handoff-manifest.json\n`,
    );

    await assert.rejects(
      verifyMemeV2AuditHandoff({ handoffDir: directory }),
      /audit manifest digest does not match/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("detects modified and extra files in a prepared handoff", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-handoff-"));
  try {
    await prepareMemeV2AuditHandoff({
      outputDir: directory,
      ...fixture(),
    });
    const sourcePath = path.join(directory, "source/Move.toml");
    await chmod(sourcePath, 0o644);
    await writeFile(sourcePath, "changed\n");
    await assert.rejects(
      verifyMemeV2AuditHandoff({ handoffDir: directory }),
      /does not match inventory/,
    );

    await writeFile(
      sourcePath,
      fixture().sourceFiles.find((file) => file.path === "Move.toml").content,
    );
    await writeFile(path.join(directory, "unexpected.txt"), "unexpected\n");
    await assert.rejects(
      verifyMemeV2AuditHandoff({ handoffDir: directory }),
      /inventory mismatch; extra=unexpected.txt/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("refuses to overwrite handoff files changed after review", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-handoff-"));
  try {
    const input = fixture();
    await prepareMemeV2AuditHandoff({ outputDir: directory, ...input });
    const guidePath = path.join(directory, "guides/audit.md");
    await chmod(guidePath, 0o644);
    await writeFile(guidePath, "# Changed\n");
    await assert.rejects(
      prepareMemeV2AuditHandoff({ outputDir: directory, ...input }),
      /refusing to overwrite changed audit handoff file/,
    );
    assert.equal(await readFile(guidePath, "utf8"), "# Changed\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects path traversal in an audit manifest", async () => {
  const input = fixture();
  const manifest = JSON.parse(input.auditManifestBytes.toString("utf8"));
  manifest.scope.files[0].path = "../Move.toml";
  const directory = await mkdtemp(path.join(os.tmpdir(), "meme-v2-handoff-"));
  try {
    await assert.rejects(
      prepareMemeV2AuditHandoff({
        outputDir: directory,
        ...input,
        auditManifestBytes: Buffer.from(`${JSON.stringify(manifest)}\n`),
      }),
      /path is unsafe/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
