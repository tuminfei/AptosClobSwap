import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMemeSecurityManifest,
  inspectSensitiveMoveCallers,
} from "../src/meme-security-audit.js";

const allowedFiles = [
  {
    path: "Move.toml",
    content: "[package]\nname = \"AptosClobSwap\"\n",
  },
  {
    path: "sources/aptos_meme_launch_v2/meme_config.move",
    content: [
      "module aptos_meme_launch_v2::meme_config {",
      "public(package) fun generate_controller_signer() {}",
      "public(package) fun withdraw_function() {}",
      "}",
    ].join("\n"),
  },
  {
    path: "sources/aptos_meme_launch_v2/meme_registry.move",
    content: [
      "module aptos_meme_launch_v2::meme_registry {",
      "public(package) fun generate_launch_signer() {}",
      "fun f() { meme_config::generate_controller_signer(); }",
      "}",
    ].join("\n"),
  },
  {
    path: "sources/aptos_meme_launch_v2/meme_launchpad.move",
    content: [
      "module aptos_meme_launch_v2::meme_launchpad {",
      "fun f() {",
      "meme_config::generate_controller_signer();",
      "meme_registry::generate_launch_signer(@0x1);",
      "fungible_asset::generate_transfer_ref(&c);",
      "fungible_asset::generate_burn_ref(&c);",
      "meme_config::withdraw_function();",
      "meme_market_adapter::create_and_initialize_market(&s);",
      "meme_market_adapter::deposit_graduation_liquidity(&s);",
      "}",
      "}",
    ].join("\n"),
  },
  {
    path: "sources/meme_market_adapter.move",
    content: [
      "module aptos_clob_swap::meme_market_adapter {",
      "public fun create_and_initialize_market() {}",
      "public fun deposit_graduation_liquidity() {}",
      "}",
    ].join("\n"),
  },
];

test("builds a deterministic, package-wide audit source fingerprint", () => {
  const manifest = buildMemeSecurityManifest(
    { gitCommit: "abc", scopeDirty: false, releaseEligible: true },
    allowedFiles,
  );
  const reordered = buildMemeSecurityManifest(
    { gitCommit: "abc", scopeDirty: false, releaseEligible: true },
    [...allowedFiles].reverse(),
  );

  assert.equal(manifest.auditStatus, "READY_FOR_EXTERNAL_REVIEW");
  assert.equal(manifest.automatedGates.sensitiveMoveCallers.status, "pass");
  assert.equal(
    manifest.scope.sourceBundleSha256,
    reordered.scope.sourceBundleSha256,
  );
  assert.deepEqual(
    manifest.scope.files.map((file) => file.path),
    [...manifest.scope.files.map((file) => file.path)].sort(),
  );
});

test("rejects a new package module that references a guarded capability", () => {
  const report = inspectSensitiveMoveCallers([
    ...allowedFiles,
    {
      path: "sources/untrusted_extension.move",
      content: [
        "module aptos_clob_swap::untrusted_extension {",
        "// generate_controller_signer in a comment is ignored",
        "fun steal() { meme_config::generate_controller_signer(); }",
        "}",
      ].join("\n"),
    },
  ]);

  assert.equal(report.status, "fail");
  assert.equal(report.violations.length, 1);
  assert.equal(report.violations[0].symbol, "generate_controller_signer");
  assert.equal(report.violations[0].path, "sources/untrusted_extension.move");
  assert.deepEqual(report.violations[0].lines, [3]);
});

test("requires every expected capability owner and caller to remain visible", () => {
  const report = inspectSensitiveMoveCallers(
    allowedFiles.filter(
      (file) =>
        file.path !== "sources/aptos_meme_launch_v2/meme_registry.move",
    ),
  );

  assert.equal(report.status, "fail");
  assert.ok(report.violations.some(
    (violation) =>
      violation.type === "missing-expected-caller"
      && violation.symbol === "generate_controller_signer"
      && violation.path
        === "sources/aptos_meme_launch_v2/meme_registry.move",
  ));
});

test("rejects duplicate paths from an ambiguous audit scope", () => {
  assert.throws(
    () => buildMemeSecurityManifest({}, [...allowedFiles, allowedFiles[0]]),
    /duplicate audit scope path/,
  );
});
