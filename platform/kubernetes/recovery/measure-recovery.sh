#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Platform — Recovery Point & Time Objective (RPO / RTO) Measurement
# Calculates real, observed RPO and RTO from recorded timestamps, distinguishing
# observed measurements from unapproved or proposed release budgets.
# Canonical Reference: docs/architecture/BASELINE.md, Issue #167
# ==============================================================================
set -euo pipefail

BACKUP_MANIFEST=""
TIMESTAMPS_FILE=""
OUTPUT_REPORT=""

usage() {
  cat << EOF
Usage: $(basename "$0") [OPTIONS]

Options:
  --manifest <PATH>        Path to backup-manifest.json with a separately recorded checkpoint
  --timestamps <PATH>      Path to JSON file containing recovery execution timestamps
  --output <PATH>          Path to save formatted RPO/RTO report (optional)
  -h, --help               Show this help message
EOF
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --manifest) BACKUP_MANIFEST="$2"; shift 2 ;;
    --timestamps) TIMESTAMPS_FILE="$2"; shift 2 ;;
    --output) OUTPUT_REPORT="$2"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done

python3 - "$BACKUP_MANIFEST" "$TIMESTAMPS_FILE" "$OUTPUT_REPORT" <<'PYTHON'
import json
import sys
from datetime import datetime, timezone

manifest_path, timestamps_path, output_path = sys.argv[1:]
milestones = (
    "last_consistent_checkpoint_at",
    "failure_detected_at",
    "recovery_started_at",
    "restore_completed_at",
    "application_readiness_at",
    "business_verification_completed_at",
)


def read_object(path, label):
    if not path:
        return {}
    try:
        with open(path, encoding="utf-8") as stream:
            value = json.load(stream)
    except (OSError, UnicodeError, ValueError):
        sys.exit(f"Invalid or unavailable {label} JSON")
    if not isinstance(value, dict):
        sys.exit(f"Expected a JSON object for {label}")
    return value


def parse_iso(name, value):
    if value is None:
        return None
    try:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, TypeError, ValueError):
        sys.exit(f"Invalid timestamp for {name}")
    if timestamp.tzinfo is None:
        sys.exit(f"Timestamp for {name} requires a timezone")
    return timestamp


manifest = read_object(manifest_path, "backup manifest")
timestamps = read_object(timestamps_path, "recovery timestamps")
timestamp_values = {name: timestamps.get(name) for name in milestones}
manifest_checkpoint = manifest.get("last_consistent_checkpoint_at")
if (timestamp_values["last_consistent_checkpoint_at"] is None
        and manifest_checkpoint != manifest.get("capture_started_at")):
    timestamp_values["last_consistent_checkpoint_at"] = manifest_checkpoint

parsed = {name: parse_iso(name, value) for name, value in timestamp_values.items()}
recorded = [(name, timestamp) for name, timestamp in parsed.items() if timestamp is not None]
for (prior_name, prior), (current_name, current) in zip(recorded, recorded[1:]):
    if current < prior:
        sys.exit(f"Recovery timeline is out of order: {current_name} precedes {prior_name}")

t_checkpoint, t_failure, t_recovery_start, _, t_app_ready, t_biz_verified = parsed.values()
t_checkpoint_str, t_failure_str, t_recovery_start_str, t_restore_complete_str, t_app_ready_str, t_biz_verified_str = (
    timestamp_values.values()
)
start_boundary = t_recovery_start or t_failure
observed_rpo_sec = int((t_failure - t_checkpoint).total_seconds()) if t_failure and t_checkpoint else None
observed_rto_sec = (
    int((t_biz_verified - start_boundary).total_seconds())
    if start_boundary and t_app_ready and t_biz_verified else None
)

print("=" * 80)
print("             SWIFTDROP RPO & RTO RECOVERY MEASUREMENT EVIDENCE                  ")
print("=" * 80)

print(f"Timestamp Log:")
print(f"  Last Consistent Checkpoint:        {t_checkpoint_str or 'MISSING'}")
print(f"  Failure Detected:                  {t_failure_str or 'MISSING'}")
print(f"  Recovery Execution Started:        {t_recovery_start_str or 'MISSING'}")
print(f"  Database Restore Completed:        {t_restore_complete_str or 'MISSING'}")
print(f"  Application Readiness Achieved:    {t_app_ready_str or 'MISSING'}")
print(f"  Business Verification Completed:   {t_biz_verified_str or 'MISSING'}")
print("-" * 80)

print(f"OBSERVED RPO (Recovery Point Objective):")
if observed_rpo_sec is not None:
    print(f"  Measured: {observed_rpo_sec} seconds ({observed_rpo_sec // 60}m {observed_rpo_sec % 60}s)")
else:
    print(f"  Measured: UNMEASURED (Missing checkpoint or failure timestamp)")
print(f"  Budget Status: NOT APPROVED (Pending formal team decision in ADR)")

print("")
print(f"OBSERVED RTO (Recovery Time Objective):")
if observed_rto_sec is not None:
    print(f"  Measured: {observed_rto_sec} seconds ({observed_rto_sec // 60}m {observed_rto_sec % 60}s)")
else:
    print(f"  Measured: UNMEASURED (Missing recovery start, application readiness or business verification timestamp)")
print(f"  Budget Status: NOT APPROVED (Pending formal team decision in ADR)")

print("-" * 80)
print("NOTE: A successful restore drill with an UNAPPROVED budget does not automatically")
print("satisfy full production release acceptance. Team budget sign-off is required.")
print("=" * 80)

if output_path:
    report = {
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "timestamps": timestamp_values,
        "rpo": {
            "observed_seconds": observed_rpo_sec,
            "approved_budget_seconds": None,
            "status": "NOT APPROVED (pending team budget decision)"
        },
        "rto": {
            "observed_seconds": observed_rto_sec,
            "approved_budget_seconds": None,
            "status": "NOT APPROVED (pending team budget decision)"
        }
    }
    with open(output_path, "w", encoding="utf-8") as out:
        json.dump(report, out, indent=2)
    print(f"✓ Formatted measurement report saved to {output_path}")
PYTHON
