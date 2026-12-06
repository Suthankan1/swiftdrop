"""
Master CLI and orchestration runner for recovery consistency verification (Issue #168).
Supports Mode A (Offline Deterministic Verification) and Mode B (Operator Checkpoint Verification).
Enforces fail-closed evaluation, read-only database connections, and structured reporting.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Tuple

from .fixtures import build_deterministic_baseline_snapshot
from .models import (
    DomainCheckResult,
    InvariantResult,
    RecoveryMetadata,
    VerificationReport,
    VerificationStatus,
)
from .negative_fixtures import NEGATIVE_FIXTURE_FACTORIES, create_corrupted_snapshot
from .postgres_checkpoint import CheckpointUnavailable, TARGETS, loopback_connections, query_target
from .verifier import RecoveryConsistencyVerifier

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_REPORTS_DIR = REPO_ROOT / "build" / "reports" / "recovery"


class RecoveryVerificationRunner:
    """Orchestrates Mode A (offline) and Mode B (operator-checkpoint) consistency verification."""

    def __init__(
        self,
        mode: str = "offline",
        metadata: Optional[RecoveryMetadata] = None,
        output_json: Optional[str] = None,
        output_md: Optional[str] = None,
    ):
        self.mode = mode
        self.metadata = metadata or self._default_metadata(mode)
        self.output_json = output_json
        self.output_md = output_md

    @staticmethod
    def _default_metadata(mode: str) -> RecoveryMetadata:
        if mode != "operator-checkpoint":
            return RecoveryMetadata()
        return RecoveryMetadata(
            candidate_sha="UNRECORDED",
            backup_set_id="UNRECORDED",
            snapshot_cutoff="UNRECORDED",
            observed_rpo_seconds=None,
            observed_rto_seconds=None,
            restored_databases=[],
        )

    def run_mode_a_offline(self) -> Tuple[int, VerificationReport]:
        """
        Mode A: Offline deterministic verification.
        Validates fixture generation, baseline snapshot invariants, RPO point-in-time boundary,
        and executes regression checks across all 15+ negative corruption scenarios.
        """
        print("=" * 80)
        print(" SWIFTDROP RECOVERY CONSISTENCY VERIFICATION — MODE A (OFFLINE DETERMINISTIC)")
        print("=" * 80)
        print(f" Environment:        {self.metadata.environment}")
        print(f" Parent Issue:       {self.metadata.parent_issue} (@Suthankan1)")
        print(f" Governing Issue:    {self.metadata.governing_issue} (@Sinthuha-n)")
        print(f" Candidate SHA:      {self.metadata.candidate_sha}")
        print(f" Backup Set ID:      {self.metadata.backup_set_id}")
        print(f" Snapshot Cutoff:    {self.metadata.snapshot_cutoff}")
        print(f" Execution Time:     {datetime.now(timezone.utc).isoformat()}")
        print("-" * 80)

        # 1. Baseline Snapshot Verification
        print("\n[Phase 1] Evaluating Baseline Pre/Post Checkpoint Snapshot...")
        baseline = build_deterministic_baseline_snapshot(
            snapshot_id="snapshot-baseline-offline",
            environment=self.metadata.environment,
            captured_at=self.metadata.snapshot_cutoff,
        )

        verifier = RecoveryConsistencyVerifier(
            post_recovery_snapshot=baseline,
            pre_recovery_baseline=baseline,
            metadata=self.metadata,
            mode="offline",
        )
        report = verifier.run_all()

        print(f" Baseline Invariants Evaluated: {len(report.invariants)}")
        passed_inv = sum(1 for inv in report.invariants if inv.status == VerificationStatus.PASS)
        failed_inv = sum(1 for inv in report.invariants if inv.status == VerificationStatus.FAIL)
        print(f" Invariants Passed:             {passed_inv}")
        print(f" Invariants Failed:             {failed_inv}")

        # 2. Negative Regression Suite: Ensure all 15+ negative scenarios fail as expected
        print("\n[Phase 2] Evaluating Negative Corruption Scenarios (Self-Test Detection)...")
        negative_failures = []
        for name, (modifier, expected_domain) in NEGATIVE_FIXTURE_FACTORIES.items():
            corrupted_snap = create_corrupted_snapshot(modifier, name)
            neg_verifier = RecoveryConsistencyVerifier(
                post_recovery_snapshot=corrupted_snap,
                metadata=self.metadata,
                mode="offline",
            )
            neg_report = neg_verifier.run_all()
            if neg_report.overall_status != VerificationStatus.FAIL:
                negative_failures.append((name, f"Expected FAIL but got {neg_report.overall_status.value}"))
            else:
                print(f"  ✓ {name}: Correctly detected and rejected")

        if negative_failures:
            print(f"\n[ERROR] {len(negative_failures)} negative corruption scenario(s) were NOT detected:")
            for name, err in negative_failures:
                print(f"   - {name}: {err}")
            return 1, report

        print(f"\n✓ All {len(NEGATIVE_FIXTURE_FACTORIES)} negative corruption scenarios successfully detected and rejected.")

        # 3. Print Domain Summary
        print("\n" + "=" * 80)
        print(" DOMAIN VERIFICATION SUMMARY MATRIX")
        print("=" * 80)
        print(f"{'Domain':<25} | {'Status':<10} | {'Passed':<8} | {'Failed':<8} | {'Notes'}")
        print("-" * 80)
        for dom_name, dom_res in report.domains.items():
            print(f"{dom_name:<25} | {dom_res.status.value:<10} | {dom_res.invariants_passed:<8} | {dom_res.invariants_failed:<8} | Verified against v1.3")

        print("-" * 80)
        print(f"Overall Result: {report.overall_status.value}")

        self._write_reports(report)
        exit_code = 0 if report.overall_status == VerificationStatus.PASS else 1
        return exit_code, report

    def run_mode_b_operator_checkpoint(
        self,
        accounts_target: Optional[str] = None,
        pricing_target: Optional[str] = None,
        delivery_target: Optional[str] = None,
        comms_target: Optional[str] = None,
        keycloak_target: Optional[str] = None,
        *,
        check_postgres: bool = False,
    ) -> Tuple[int, VerificationReport]:
        """Verify the isolated PostgreSQL subset of an operator checkpoint."""
        print("SWIFTDROP RECOVERY CONSISTENCY VERIFICATION — MODE B (OPERATOR CHECKPOINT)")
        targets = {
            "accounts": accounts_target or os.environ.get("RECOVERY_ACCOUNTS_DB"),
            "pricing": pricing_target or os.environ.get("RECOVERY_PRICING_DB"),
            "delivery": delivery_target or os.environ.get("RECOVERY_DELIVERY_DB"),
            "comms": comms_target or os.environ.get("RECOVERY_COMMS_DB"),
            "keycloak": keycloak_target or os.environ.get("RECOVERY_KEYCLOAK_DB"),
        }
        metadata = self.metadata if self.mode == "operator-checkpoint" else self._default_metadata("operator-checkpoint")
        report = VerificationReport(
            report_id="rep-operator-checkpoint",
            generated_at=datetime.now(timezone.utc).isoformat(),
            verification_mode="operator-checkpoint",
            overall_status=VerificationStatus.BLOCKED,
            metadata=replace(metadata, restored_databases=[]),
        )
        missing = [component for component, target in targets.items() if not target]
        if missing:
            report.unverified_items.extend(f"Operator target database for {component}" for component in missing)
        elif invalid := next((component for component, target in targets.items()
                             if target != TARGETS[component].database), None):
            report.overall_status = VerificationStatus.FAIL
            report.unverified_items.append(f"Declared {invalid} target must be its isolated drill database name")
        elif check_postgres:
            self._run_postgres_checks(report)
        else:
            report.unverified_items.append("Live restored database consistency checks")
        for item in report.unverified_items:
            print(f"- {item}")
        print(f"Status: {report.overall_status.value}")
        self._write_reports(report)
        return (1 if report.overall_status == VerificationStatus.FAIL else 2), report

    def _run_postgres_checks(self, report: VerificationReport) -> None:
        try:
            connections = loopback_connections(os.environ)
        except CheckpointUnavailable as error:
            report.unverified_items.append(str(error))
            return

        verified_databases = []
        for component, target in TARGETS.items():
            try:
                observations = query_target(component, *connections[component])
            except CheckpointUnavailable as error:
                report.unverified_items.append(str(error))
                continue
            verified_databases.append(target.database)
            for index, (check, (checked, rejected)) in enumerate(zip(target.checks, observations, strict=True), 1):
                status = VerificationStatus.FAIL if rejected else VerificationStatus.PASS
                report.invariants.append(InvariantResult(
                    f"PG-{component.upper()}-{index}", check.domain, check.description, status,
                    "Restored rows violate the database check." if rejected else "Read-only query completed.",
                    records_checked=checked, violations_count=rejected,
                ))
                report.domains[check.domain.value] = DomainCheckResult(
                    check.domain, status, invariants_passed=int(not rejected), invariants_failed=int(bool(rejected)),
                )
                if rejected:
                    report.overall_status = VerificationStatus.FAIL
        report.metadata = replace(report.metadata, restored_databases=verified_databases)
        report.unverified_items.extend([
            "Restored data compared with the independent backup and checkpoint cutoff",
            "Cross-service application and identity checks",
            "Kafka checkpoint replay and private proof content and access",
            "Approved recovery objectives and verified timing",
        ])

    def _write_reports(self, report: VerificationReport):
        if self.output_json:
            out_p = Path(self.output_json)
            out_p.parent.mkdir(parents=True, exist_ok=True)
            with open(out_p, "w", encoding="utf-8") as f:
                json.dump(report.to_dict(), f, indent=2)
            print(f"\n✓ Machine-readable report saved to: {out_p}")

        if self.output_md:
            out_md_p = Path(self.output_md)
            out_md_p.parent.mkdir(parents=True, exist_ok=True)
            with open(out_md_p, "w", encoding="utf-8") as f:
                f.write(self._generate_markdown_report(report))
            print(f"✓ Human-readable markdown report saved to: {out_md_p}")

    def _generate_markdown_report(self, report: VerificationReport) -> str:
        def format_seconds(seconds: Optional[int]) -> str:
            return f"{seconds}s" if seconds is not None else "UNRECORDED"

        md = f"""# SwiftDrop Post-Rollback Application Consistency Verification Report

- **Report ID:** `{report.report_id}`
- **Generated At:** `{report.generated_at}`
- **Verification Mode:** `{report.verification_mode}`
- **Overall Status:** **`{report.overall_status.value}`**
- **Parent Recovery Issue:** {report.metadata.parent_issue} (@Suthankan1)
- **Application Verification Issue:** {report.metadata.governing_issue} (@Sinthuha-n)
- **Candidate Commit SHA:** `{report.metadata.candidate_sha}`
- **Backup Set ID:** `{report.metadata.backup_set_id}`
- **Snapshot Cutoff:** `{report.metadata.snapshot_cutoff}`
- **RPO / RTO:** Observed RPO `{format_seconds(report.metadata.observed_rpo_seconds)}`, Observed RTO `{format_seconds(report.metadata.observed_rto_seconds)}` ({report.metadata.budget_approval_status})

---

## 1. Executive Summary

The invariant results below describe the checks this run executed in the recorded verification mode. The unverified items list identifies evidence that is still required.

---

## 2. Invariant Results Matrix

| Invariant ID | Domain | Description | Status | Checked | Violations | Message |
|---|---|---|---|---|---|---|
"""
        for inv in report.invariants:
            md += f"| `{inv.invariant_id}` | {inv.domain.value} | {inv.description} | **{inv.status.value}** | {inv.records_checked} | {inv.violations_count} | {inv.message} |\n"

        md += """
---

## 3. Domain Summary

| Domain | Status | Passed Checks | Failed Checks |
|---|---|---|---|
"""
        for dom_name, dom_res in report.domains.items():
            md += f"| {dom_name} | **{dom_res.status.value}** | {dom_res.invariants_passed} | {dom_res.invariants_failed} |\n"

        md += "\n---\n\n## 4. Unverified Items & Recommendations\n\n"
        for item in report.unverified_items:
            md += f"- **Unverified:** {item}\n"
        for rec in report.recommendations:
            md += f"- **Recommendation:** {rec}\n"

        return md
