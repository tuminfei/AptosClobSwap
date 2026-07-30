#!/usr/bin/env bash

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OFFCHAIN_DIR="$PROJECT_DIR/offchain"
AUDIT_MANIFEST="$PROJECT_DIR/.audit/meme-v2-security-manifest.json"
AUDIT_HANDOFF_ROOT="$PROJECT_DIR/.audit/handoff"
AUDIT_ATTESTATION="$PROJECT_DIR/.release/meme-v2-audit-attestation.json"
AUDIT_FINDINGS="$PROJECT_DIR/.release/meme-v2-audit-findings.json"
CANARY_CONFIG="$PROJECT_DIR/config/meme-v2.devnet-canary.json"
VERIFICATION_OUTPUT="$PROJECT_DIR/.audit/devnet-audit-verification.json"

COMMAND=""
AUDIT_REPORT=""
INSTALL_DEPENDENCIES=0
OFFLINE_ONLY=0

usage() {
  cat <<'EOF'
Prepare or verify the independent audit required before a Devnet release.

Usage:
  scripts/devnet-audit.sh prepare [--install]
  scripts/devnet-audit.sh verify --report <path> [--offline-only] [--output <path>]

Commands:
  prepare  Build a clean Move source manifest, validate the threat model,
           create an immutable auditor handoff, and verify every handoff byte.
  verify   Verify the external report digest, finalized findings register,
           auditor attestation, immutable handoff, canary admission, and the
           read-only devnet-release preflight.

Options:
  --report <path>   Final independent audit report; required by verify
  --output <path>   Private-key-free verification evidence JSON
  --install         Run npm ci before prepare
  --offline-only    Skip the Devnet RPC/ABI part of release preflight
  -h, --help        Show this help

This script never fills or signs an audit decision, reads a Publisher key, or
submits an Aptos transaction. There is intentionally no skip-audit option.
EOF
}

if (($# == 0)); then
  usage >&2
  exit 2
fi
case "$1" in
  prepare|verify) COMMAND="$1"; shift ;;
  -h|--help) usage; exit 0 ;;
  *) echo "Unknown command: $1" >&2; usage >&2; exit 2 ;;
esac

while (($# > 0)); do
  case "$1" in
    --report) AUDIT_REPORT="${2:?Missing value for --report}"; shift 2 ;;
    --output) VERIFICATION_OUTPUT="${2:?Missing value for --output}"; shift 2 ;;
    --install) INSTALL_DEPENDENCIES=1; shift ;;
    --offline-only) OFFLINE_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ "$COMMAND" != "prepare" && "$INSTALL_DEPENDENCIES" == "1" ]]; then
  echo "--install is valid only with prepare." >&2
  exit 2
fi
if [[ "$COMMAND" != "verify" && "$OFFLINE_ONLY" == "1" ]]; then
  echo "--offline-only is valid only with verify." >&2
  exit 2
fi
if [[ "$COMMAND" == "verify" && -z "$AUDIT_REPORT" ]]; then
  echo "verify requires --report <final-independent-audit-report>." >&2
  exit 2
fi

for required_command in git jq node npm shasum; do
  command -v "$required_command" >/dev/null 2>&1 || {
    echo "Required command not found: $required_command" >&2
    exit 1
  }
done

sha256_file() {
  shasum -a 256 "$1" | awk '{print $1}'
}

require_file() {
  if [[ ! -f "$1" ]]; then
    echo "Required audit file not found: $1" >&2
    exit 1
  fi
}

require_independent_report() {
  if [[ ! -f "$AUDIT_REPORT" ]]; then
    cat >&2 <<EOF
Independent audit report not found: $AUDIT_REPORT

The --report value must be replaced with the real report file returned by the
independent auditor; /secure/reviews/meme-v2-final-audit.pdf is only an example.
First send the complete directory printed by:
  ./scripts/devnet-audit.sh prepare

After the auditor returns the report, finalized findings JSON, and approved
attestation JSON, place them in protected storage and rerun verify with the
report's actual path.
EOF
    exit 1
  fi
}

prepare_audit() {
  if [[ "$INSTALL_DEPENDENCIES" == "1" ]]; then
    npm --prefix "$OFFCHAIN_DIR" ci
  elif [[ ! -d "$OFFCHAIN_DIR/node_modules" ]]; then
    echo "Offchain dependencies are missing. Rerun with --install." >&2
    exit 1
  fi

  echo "Step 1/4: building the clean Move audit manifest..."
  node "$OFFCHAIN_DIR/scripts/build-meme-v2-audit-manifest.js" \
    --output "$AUDIT_MANIFEST"

  echo "Step 2/4: validating the versioned threat model..."
  npm --prefix "$OFFCHAIN_DIR" run check:meme-v2-threat-model

  echo "Step 3/4: preparing the immutable auditor handoff..."
  handoff_output="$(
    node "$OFFCHAIN_DIR/scripts/prepare-meme-v2-audit-handoff.js" \
      --project-dir "$PROJECT_DIR" \
      --manifest "$AUDIT_MANIFEST"
  )"
  printf '%s\n' "$handoff_output"
  handoff_dir="$(
    sed -n 's/^Meme V2 audit handoff: //p' <<<"$handoff_output" | tail -n 1
  )"
  if [[ -z "$handoff_dir" || ! -d "$handoff_dir" ]]; then
    echo "Unable to identify the prepared audit handoff directory." >&2
    exit 1
  fi

  echo "Step 4/4: verifying the immutable handoff..."
  node "$OFFCHAIN_DIR/scripts/check-meme-v2-audit-handoff.js" \
    --handoff-dir "$handoff_dir"

  source_hash="$(jq -er '.scope.sourceBundleSha256' "$AUDIT_MANIFEST")"
  threat_hash="$(jq -er '.threatModel.modelSha256' "$AUDIT_MANIFEST")"
  handoff_hash="$(awk '{print $1}' "$handoff_dir/handoff-manifest.sha256")"

  echo "Devnet audit preparation passed."
  echo "  Source bundle SHA-256: $source_hash"
  echo "  Threat model SHA-256: $threat_hash"
  echo "  Handoff manifest SHA-256: $handoff_hash"
  echo "  Auditor handoff: $handoff_dir"
  echo "  Response templates: $handoff_dir/templates"
  echo "Next: send the complete read-only handoff to an independent auditor."
}

verify_audit() {
  require_independent_report
  require_file "$AUDIT_MANIFEST"
  require_file "$AUDIT_ATTESTATION"
  require_file "$AUDIT_FINDINGS"
  require_file "$CANARY_CONFIG"

  echo "Step 1/5: checking report, source, threat-model, and register digests..."
  source_hash="$(jq -er '
    select(.releaseEligible == true and .scopeDirty == false)
    | .scope.sourceBundleSha256
    | select(type == "string" and test("^[0-9a-f]{64}$"))
  ' "$AUDIT_MANIFEST")"
  threat_hash="$(jq -er '
    .threatModel.modelSha256
    | select(type == "string" and test("^[0-9a-f]{64}$"))
  ' "$AUDIT_MANIFEST")"
  report_hash="$(sha256_file "$AUDIT_REPORT")"
  findings_hash="$(sha256_file "$AUDIT_FINDINGS")"
  manifest_hash="$(sha256_file "$AUDIT_MANIFEST")"
  attestation_hash="$(sha256_file "$AUDIT_ATTESTATION")"
  canary_hash="$(sha256_file "$CANARY_CONFIG")"

  jq -e \
    --arg source "$source_hash" \
    --arg report "$report_hash" \
    '
      .sourceBundleSha256 == $source
      and .auditReportSha256 == $report
      and (.auditReportReference | type == "string" and length > 0 and . != "PENDING")
      and (.finalizedAt | type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T"))
      and (.findings | type == "array")
    ' "$AUDIT_FINDINGS" >/dev/null || {
      echo "Findings register is not finalized or does not bind the report/source." >&2
      exit 1
    }

  jq -e \
    --arg source "$source_hash" \
    --arg threat "$threat_hash" \
    --arg report "$report_hash" \
    --arg findings "$findings_hash" \
    --arg reportReference "$(jq -r '.auditReportReference' "$AUDIT_FINDINGS")" \
    '
      .decision == "approved"
      and .sourceBundleSha256 == $source
      and .threatModelSha256 == $threat
      and .reportSha256 == $report
      and .findingsRegisterSha256 == $findings
      and .reportReference == $reportReference
      and (.auditor | type == "string" and length > 0 and . != "PENDING")
      and (.signedAt | type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T"))
    ' "$AUDIT_ATTESTATION" >/dev/null || {
      echo "Auditor attestation is not approved or its evidence bindings drifted." >&2
      exit 1
    }

  echo "Step 2/5: validating and closing the independent findings register..."
  node "$OFFCHAIN_DIR/scripts/check-meme-v2-audit-findings.js" \
    --register "$AUDIT_FINDINGS" \
    --source-bundle-sha256 "$source_hash" \
    --audit-report-sha256 "$report_hash"

  echo "Step 3/5: running the offline fail-closed canary admission gate..."
  admission_args=(
    --project-dir "$PROJECT_DIR"
    --canary-config "$CANARY_CONFIG"
    --audit-manifest "$AUDIT_MANIFEST"
    --audit-attestation "$AUDIT_ATTESTATION"
    --audit-findings "$AUDIT_FINDINGS"
    --audit-handoff-root "$AUDIT_HANDOFF_ROOT"
  )
  node "$OFFCHAIN_DIR/scripts/check-meme-v2-canary-admission.js" \
    "${admission_args[@]}"

  devnet_preflight=false
  if [[ "$OFFLINE_ONLY" == "0" ]]; then
    echo "Step 4/5: running the read-only Devnet release preflight..."
    "$SCRIPT_DIR/devnet-release.sh" \
      --preflight-only \
      --canary-config "$CANARY_CONFIG" \
      --audit-manifest "$AUDIT_MANIFEST" \
      --audit-attestation "$AUDIT_ATTESTATION" \
      --audit-findings "$AUDIT_FINDINGS" \
      --audit-handoff-root "$AUDIT_HANDOFF_ROOT"
    devnet_preflight=true
  else
    echo "Step 4/5: skipped Devnet RPC/ABI preflight (--offline-only)."
  fi

  echo "Step 5/5: writing private-key-free verification evidence..."
  mkdir -p "$(dirname "$VERIFICATION_OUTPUT")"
  output_tmp="$VERIFICATION_OUTPUT.tmp"
  jq -n \
    --arg generatedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg gitCommit "$(git -C "$PROJECT_DIR" rev-parse HEAD)" \
    --arg sourceBundleSha256 "$source_hash" \
    --arg threatModelSha256 "$threat_hash" \
    --arg auditManifestSha256 "$manifest_hash" \
    --arg auditReportFile "$(basename "$AUDIT_REPORT")" \
    --arg auditReportSha256 "$report_hash" \
    --arg auditFindingsSha256 "$findings_hash" \
    --arg auditAttestationSha256 "$attestation_hash" \
    --arg canaryConfigSha256 "$canary_hash" \
    --arg auditor "$(jq -r '.auditor' "$AUDIT_ATTESTATION")" \
    --arg signedAt "$(jq -r '.signedAt' "$AUDIT_ATTESTATION")" \
    --argjson devnetPreflightPassed "$devnet_preflight" \
    '{
      schemaVersion: 1,
      generatedAt: $generatedAt,
      gitCommit: $gitCommit,
      sourceBundleSha256: $sourceBundleSha256,
      threatModelSha256: $threatModelSha256,
      auditManifestSha256: $auditManifestSha256,
      auditReport: {
        file: $auditReportFile,
        sha256: $auditReportSha256
      },
      auditFindingsSha256: $auditFindingsSha256,
      auditAttestationSha256: $auditAttestationSha256,
      canaryConfigSha256: $canaryConfigSha256,
      auditor: $auditor,
      signedAt: $signedAt,
      offlineAdmissionPassed: true,
      devnetPreflightPassed: $devnetPreflightPassed,
      releaseReady: $devnetPreflightPassed
    }' >"$output_tmp"
  mv "$output_tmp" "$VERIFICATION_OUTPUT"

  if [[ "$devnet_preflight" == "true" ]]; then
    echo "Devnet audit and release preflight passed."
    echo "Next: ./scripts/devnet-release.sh --start-docker --port 3300 --bind 0.0.0.0"
  else
    echo "Offline audit verification passed; Devnet release is not yet marked ready."
    echo "Rerun verify without --offline-only before publication."
  fi
  echo "  Evidence: $VERIFICATION_OUTPUT"
}

case "$COMMAND" in
  prepare) prepare_audit ;;
  verify) verify_audit ;;
esac
