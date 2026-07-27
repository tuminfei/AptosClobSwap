import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const SHA256 = /^[0-9a-f]{64}$/;
const GIT_COMMIT = /^[0-9a-f]{40}$/;
const HANDOFF_MANIFEST = "handoff-manifest.json";
const HANDOFF_CHECKSUM = "handoff-manifest.sha256";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function safeRelativePath(value) {
  if (
    typeof value !== "string"
    || value === ""
    || value.includes("\\")
    || value.includes("\0")
    || path.posix.isAbsolute(value)
  ) {
    return null;
  }
  const normalized = path.posix.normalize(value);
  return normalized === value
    && normalized !== "."
    && normalized !== ".."
    && !normalized.startsWith("../")
    ? normalized
    : null;
}

function resolveInside(root, relativePath) {
  const safePath = safeRelativePath(relativePath);
  if (safePath == null) throw new Error(`unsafe handoff path: ${relativePath}`);
  const target = path.resolve(root, safePath);
  const prefix = `${path.resolve(root)}${path.sep}`;
  if (!target.startsWith(prefix)) {
    throw new Error(`handoff path escapes output directory: ${relativePath}`);
  }
  return target;
}

function parseAuditManifest(bytes) {
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  const violations = [];
  if (manifest?.schemaVersion !== 1) {
    violations.push("audit manifest schemaVersion must equal 1");
  }
  if (manifest?.scopeDirty !== false || manifest?.releaseEligible !== true) {
    violations.push("audit manifest must be clean and release eligible");
  }
  if (typeof manifest?.gitCommit !== "string" || !GIT_COMMIT.test(manifest.gitCommit)) {
    violations.push("audit manifest gitCommit must be a lowercase Git commit");
  }
  if (
    typeof manifest?.scope?.sourceBundleSha256 !== "string"
    || !SHA256.test(manifest.scope.sourceBundleSha256)
  ) {
    violations.push("audit manifest source bundle SHA-256 is invalid");
  }
  if (!Array.isArray(manifest?.scope?.files) || manifest.scope.files.length === 0) {
    violations.push("audit manifest source file inventory is empty");
  }
  if (
    typeof manifest?.threatModel?.modelSha256 !== "string"
    || !SHA256.test(manifest.threatModel.modelSha256)
  ) {
    violations.push("audit manifest threat model SHA-256 is invalid");
  }

  const files = [];
  const seen = new Set();
  for (const [index, file] of (manifest?.scope?.files ?? []).entries()) {
    const filePath = safeRelativePath(file?.path);
    if (
      filePath == null
      || (filePath !== "Move.toml" && !filePath.startsWith("sources/"))
    ) {
      violations.push(`audit manifest scope.files[${index}].path is unsafe`);
      continue;
    }
    if (seen.has(filePath)) {
      violations.push(`audit manifest contains duplicate path ${filePath}`);
      continue;
    }
    seen.add(filePath);
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0) {
      violations.push(`audit manifest ${filePath} byte count is invalid`);
    }
    if (typeof file.sha256 !== "string" || !SHA256.test(file.sha256)) {
      violations.push(`audit manifest ${filePath} SHA-256 is invalid`);
    }
    files.push({
      path: filePath,
      bytes: file.bytes,
      sha256: file.sha256,
    });
  }
  if (manifest?.scope?.fileCount !== files.length) {
    violations.push("audit manifest fileCount does not match its inventory");
  }
  if (violations.length > 0) {
    throw new Error(`invalid Meme V2 audit manifest: ${violations.join("; ")}`);
  }
  return { manifest, files };
}

function sourceBundleSha256(files) {
  return sha256(
    [...files]
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((file) => `${file.path}\0${file.sha256}\n`)
      .join(""),
  );
}

function validateSourceFiles(manifest, expectedFiles, sourceFiles) {
  const provided = new Map();
  for (const source of sourceFiles) {
    const sourcePath = safeRelativePath(source?.path);
    if (sourcePath == null || provided.has(sourcePath)) {
      throw new Error(`invalid or duplicate source snapshot path: ${source?.path}`);
    }
    provided.set(sourcePath, Buffer.from(source.content));
  }
  if (provided.size !== expectedFiles.length) {
    throw new Error("source snapshot file count does not match the audit manifest");
  }
  const verified = expectedFiles.map((file) => {
    const content = provided.get(file.path);
    if (content == null) throw new Error(`source snapshot is missing ${file.path}`);
    const digest = sha256(content);
    if (content.byteLength !== file.bytes || digest !== file.sha256) {
      throw new Error(`source snapshot does not match manifest: ${file.path}`);
    }
    return { ...file, content };
  });
  const bundleDigest = sourceBundleSha256(verified);
  if (bundleDigest !== manifest.scope.sourceBundleSha256) {
    throw new Error("source snapshot bundle SHA-256 does not match the audit manifest");
  }
  return verified;
}

async function inspectExisting(filePath, expectedBytes) {
  try {
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error(`existing handoff path is not a regular file: ${filePath}`);
    }
    const existing = await readFile(filePath);
    if (!existing.equals(expectedBytes)) {
      throw new Error(`refusing to overwrite changed audit handoff file: ${filePath}`);
    }
    return "unchanged";
  } catch (error) {
    if (error?.code === "ENOENT") return "created";
    throw error;
  }
}

async function installFiles(outputDir, files) {
  const states = [];
  for (const file of files) {
    const destination = resolveInside(outputDir, file.path);
    states.push({
      file,
      destination,
      status: await inspectExisting(destination, file.content),
    });
  }
  for (const state of states) {
    if (state.status !== "created") continue;
    await mkdir(path.dirname(state.destination), {
      recursive: true,
      mode: 0o700,
    });
    try {
      await writeFile(state.destination, state.file.content, {
        flag: "wx",
        mode: 0o444,
      });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      await inspectExisting(state.destination, state.file.content);
    }
    await chmod(state.destination, 0o444);
  }
  return states.map(({ file, status }) => ({
    path: file.path,
    status,
    bytes: file.content.byteLength,
    sha256: sha256(file.content),
  }));
}

export async function prepareMemeV2AuditHandoff({
  outputDir,
  auditManifestBytes,
  sourceFiles,
  supportingFiles,
}) {
  const resolvedOutputDir = path.resolve(outputDir);
  const { manifest, files: expectedFiles } = parseAuditManifest(auditManifestBytes);
  const verifiedSources = validateSourceFiles(
    manifest,
    expectedFiles,
    sourceFiles,
  );
  await mkdir(resolvedOutputDir, { recursive: true, mode: 0o700 });
  await chmod(resolvedOutputDir, 0o700);

  const handoffFiles = verifiedSources.map((file) => ({
    path: `source/${file.path}`,
    sourcePath: file.path,
    role: "source",
    content: file.content,
  }));
  for (const support of supportingFiles) {
    const supportPath = safeRelativePath(support?.path);
    if (supportPath == null || supportPath.startsWith("source/")) {
      throw new Error(`invalid supporting handoff path: ${support?.path}`);
    }
    const content = Buffer.from(support.content);
    const digest = sha256(content);
    if (support.expectedSha256 != null && digest !== support.expectedSha256) {
      throw new Error(`supporting file SHA-256 mismatch: ${supportPath}`);
    }
    handoffFiles.push({
      path: supportPath,
      role: support.role,
      content,
    });
  }
  const duplicate = handoffFiles.find((file, index) =>
    handoffFiles.some((other, otherIndex) =>
      otherIndex < index && other.path === file.path));
  if (duplicate) throw new Error(`duplicate handoff path: ${duplicate.path}`);

  const inventory = handoffFiles
    .map((file) => ({
      path: file.path,
      role: file.role,
      ...(file.sourcePath == null ? {} : { sourcePath: file.sourcePath }),
      bytes: file.content.byteLength,
      sha256: sha256(file.content),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
  const auditManifestFile = inventory.find(
    (file) => file.path === "evidence/meme-v2-security-manifest.json",
  );
  const threatModelFile = inventory.find(
    (file) => file.path === "evidence/meme-v2-threat-model-v1.json",
  );
  if (auditManifestFile == null || threatModelFile == null) {
    throw new Error("handoff must include the audit manifest and threat model");
  }
  if (auditManifestFile.sha256 !== sha256(auditManifestBytes)) {
    throw new Error("handoff audit manifest bytes do not match the reviewed manifest");
  }
  if (threatModelFile.sha256 !== manifest.threatModel.modelSha256) {
    throw new Error("handoff threat model does not match the audit manifest");
  }

  const handoffManifest = {
    schemaVersion: 1,
    handoffId: `meme-v2-${manifest.scope.sourceBundleSha256}`,
    packageName: manifest.packageName,
    gitCommit: manifest.gitCommit,
    sourceBundleSha256: manifest.scope.sourceBundleSha256,
    auditManifestSha256: auditManifestFile.sha256,
    threatModelSha256: threatModelFile.sha256,
    files: inventory,
  };
  const handoffManifestBytes = Buffer.from(
    `${JSON.stringify(handoffManifest, null, 2)}\n`,
  );
  const handoffManifestSha256 = sha256(handoffManifestBytes);
  const checksumBytes = Buffer.from(
    `${handoffManifestSha256}  ${HANDOFF_MANIFEST}\n`,
  );
  const installable = [
    ...handoffFiles,
    {
      path: HANDOFF_MANIFEST,
      role: "manifest",
      content: handoffManifestBytes,
    },
    {
      path: HANDOFF_CHECKSUM,
      role: "checksum",
      content: checksumBytes,
    },
  ];
  const results = await installFiles(resolvedOutputDir, installable);
  return {
    schemaVersion: 1,
    outputDir: resolvedOutputDir,
    sourceBundleSha256: manifest.scope.sourceBundleSha256,
    handoffManifestSha256,
    summary: {
      created: results.filter((result) => result.status === "created").length,
      unchanged: results.filter((result) => result.status === "unchanged").length,
      files: results.length,
    },
    files: results,
  };
}

async function walkFiles(root, relative = "") {
  const directory = relative === "" ? root : resolveInside(root, relative);
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = relative === ""
      ? entry.name
      : `${relative}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      throw new Error(`audit handoff contains a symbolic link: ${entryPath}`);
    }
    if (entry.isDirectory()) {
      files.push(...await walkFiles(root, entryPath));
    } else if (entry.isFile()) {
      files.push(entryPath);
    } else {
      throw new Error(`audit handoff contains a non-regular file: ${entryPath}`);
    }
  }
  return files;
}

export async function verifyMemeV2AuditHandoff({ handoffDir }) {
  const resolvedHandoffDir = path.resolve(handoffDir);
  const manifestBytes = await readFile(
    resolveInside(resolvedHandoffDir, HANDOFF_MANIFEST),
  );
  const checksum = await readFile(
    resolveInside(resolvedHandoffDir, HANDOFF_CHECKSUM),
    "utf8",
  );
  const handoffManifestSha256 = sha256(manifestBytes);
  if (checksum !== `${handoffManifestSha256}  ${HANDOFF_MANIFEST}\n`) {
    throw new Error("audit handoff manifest checksum does not match");
  }
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  if (
    manifest?.schemaVersion !== 1
    || typeof manifest?.sourceBundleSha256 !== "string"
    || !SHA256.test(manifest.sourceBundleSha256)
    || !Array.isArray(manifest?.files)
  ) {
    throw new Error("audit handoff manifest is invalid");
  }

  const expectedPaths = new Set([HANDOFF_MANIFEST, HANDOFF_CHECKSUM]);
  const sourceFiles = [];
  const inventory = new Map();
  for (const [index, file] of manifest.files.entries()) {
    const filePath = safeRelativePath(file?.path);
    if (filePath == null || expectedPaths.has(filePath)) {
      throw new Error(`invalid or duplicate handoff inventory path at index ${index}`);
    }
    expectedPaths.add(filePath);
    const bytes = await readFile(resolveInside(resolvedHandoffDir, filePath));
    if (
      bytes.byteLength !== file.bytes
      || sha256(bytes) !== file.sha256
    ) {
      throw new Error(`audit handoff file does not match inventory: ${filePath}`);
    }
    inventory.set(filePath, { ...file, bytesContent: bytes });
    if (file.role === "source") {
      const sourcePath = safeRelativePath(file.sourcePath);
      if (sourcePath == null || filePath !== `source/${sourcePath}`) {
        throw new Error(`audit handoff source mapping is invalid: ${filePath}`);
      }
      sourceFiles.push({
        path: sourcePath,
        bytes: file.bytes,
        sha256: file.sha256,
      });
    }
  }
  if (sourceBundleSha256(sourceFiles) !== manifest.sourceBundleSha256) {
    throw new Error("audit handoff source bundle SHA-256 does not match");
  }
  const auditManifestFile = inventory.get(
    "evidence/meme-v2-security-manifest.json",
  );
  const threatModelFile = inventory.get(
    "evidence/meme-v2-threat-model-v1.json",
  );
  if (
    auditManifestFile == null
    || auditManifestFile.sha256 !== manifest.auditManifestSha256
  ) {
    throw new Error("audit handoff audit manifest digest does not match");
  }
  if (
    threatModelFile == null
    || threatModelFile.sha256 !== manifest.threatModelSha256
  ) {
    throw new Error("audit handoff threat model digest does not match");
  }
  const embeddedAuditManifest = JSON.parse(
    auditManifestFile.bytesContent.toString("utf8"),
  );
  if (
    embeddedAuditManifest?.scope?.sourceBundleSha256
      !== manifest.sourceBundleSha256
    || embeddedAuditManifest?.gitCommit !== manifest.gitCommit
    || embeddedAuditManifest?.threatModel?.modelSha256
      !== manifest.threatModelSha256
  ) {
    throw new Error("audit handoff identity does not match its audit manifest");
  }
  const actualPaths = new Set(await walkFiles(resolvedHandoffDir));
  const extras = [...actualPaths].filter((file) => !expectedPaths.has(file));
  const missing = [...expectedPaths].filter((file) => !actualPaths.has(file));
  if (extras.length > 0 || missing.length > 0) {
    throw new Error(
      `audit handoff inventory mismatch; extra=${extras.join(",") || "none"} missing=${missing.join(",") || "none"}`,
    );
  }
  return {
    schemaVersion: 1,
    pass: true,
    handoffDir: resolvedHandoffDir,
    handoffManifestSha256,
    sourceBundleSha256: manifest.sourceBundleSha256,
    auditManifestSha256: manifest.auditManifestSha256,
    threatModelSha256: manifest.threatModelSha256,
    gitCommit: manifest.gitCommit,
    fileCount: actualPaths.size,
  };
}

export async function findMemeV2AuditHandoff({
  handoffRoot,
  sourceBundleSha256: expectedSourceBundleSha256,
  auditManifestSha256: expectedAuditManifestSha256,
}) {
  const resolvedRoot = path.resolve(handoffRoot);
  const entries = await readdir(resolvedRoot, { withFileTypes: true });
  const directories = await Promise.all(entries
    .filter((candidate) => candidate.isDirectory())
    .map(async (entry) => ({
      entry,
      modifiedAt: (await lstat(path.join(resolvedRoot, entry.name))).mtimeMs,
    })));
  const failures = [];
  for (const { entry } of directories.sort((left, right) =>
    right.modifiedAt - left.modifiedAt
    || right.entry.name.localeCompare(left.entry.name))) {
    const handoffDir = path.join(resolvedRoot, entry.name);
    try {
      const report = await verifyMemeV2AuditHandoff({ handoffDir });
      if (
        report.sourceBundleSha256 === expectedSourceBundleSha256
        && report.auditManifestSha256 === expectedAuditManifestSha256
      ) {
        return report;
      }
      failures.push(`${entry.name}: reviewed identity does not match`);
    } catch (error) {
      failures.push(`${entry.name}: ${error.message}`);
    }
  }
  throw new Error(
    `no verified audit handoff matches the clean manifest${failures.length === 0 ? "" : `; ${failures.join("; ")}`}`,
  );
}
