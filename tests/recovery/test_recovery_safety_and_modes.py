"""
Tests for recovery verification runner safety, execution modes, and secret sanitization (Issue #168).
Validates Mode A/B separation, target safety guards, and fail-closed reporting.
"""

from contextlib import redirect_stdout
from io import StringIO
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests.recovery.models import RecoveryMetadata, VerificationStatus
from tests.recovery.postgres_checkpoint import CheckpointUnavailable, TARGETS, query_target
from tests.recovery.runner import RecoveryVerificationRunner


class TestRecoverySafetyAndModes(unittest.TestCase):
    """Verifies operational safety, read-only guards, and execution modes."""

    def test_mode_a_offline_runs_and_passes(self):
        """Verifies Mode A offline deterministic verification returns exit code 0."""
        with tempfile.TemporaryDirectory() as td:
            json_out = Path(td) / "report.json"
            md_out = Path(td) / "report.md"
            runner = RecoveryVerificationRunner(
                mode="offline",
                output_json=str(json_out),
                output_md=str(md_out),
            )
            exit_code, report = runner.run_mode_a_offline()
            self.assertEqual(exit_code, 0)
            self.assertEqual(report.overall_status, VerificationStatus.PASS)
            self.assertTrue(json_out.is_file())
            self.assertTrue(md_out.is_file())

            # Read JSON and verify structure
            data = json.loads(json_out.read_text(encoding="utf-8"))
            self.assertIn("report_id", data)
            self.assertIn("metadata", data)
            self.assertIn("invariants", data)

    def test_mode_b_blocks_when_targets_missing(self):
        """Verifies Mode B fails closed with exit code 2 and BLOCKED status when targets are not provided."""
        with tempfile.TemporaryDirectory() as td:
            json_out = Path(td) / "report.json"
            runner = RecoveryVerificationRunner(
                mode="operator-checkpoint",
                output_json=str(json_out),
            )
            exit_code, report = runner.run_mode_b_operator_checkpoint()
            self.assertEqual(exit_code, 2)
            self.assertEqual(report.overall_status, VerificationStatus.BLOCKED)
            self.assertIn("Operator target database for accounts", report.unverified_items[0])

    def test_mode_b_rejects_unsafe_target_without_drill_recovery(self):
        """Security test: rejects target that does not contain '_drill_recovery'."""
        runner = RecoveryVerificationRunner(mode="operator-checkpoint")
        exit_code, report = runner.run_mode_b_operator_checkpoint(
            accounts_target="postgres://accounts_app:secret@localhost:5432/accounts_db",  # UNSAFE: live db!
            pricing_target="pricing_db_drill_recovery",
            delivery_target="delivery_db_drill_recovery",
            comms_target="communications_db_drill_recovery",
            keycloak_target="keycloak_db_drill_recovery",
        )
        self.assertEqual(exit_code, 1)
        self.assertEqual(report.overall_status, VerificationStatus.FAIL)

    def test_mode_b_blocks_when_names_pass_but_live_checks_never_run(self):
        with tempfile.TemporaryDirectory() as td:
            output = Path(td) / "report.json"
            runner = RecoveryVerificationRunner(mode="operator-checkpoint", output_json=str(output))
            exit_code, report = runner.run_mode_b_operator_checkpoint(
                "accounts_db_drill_recovery", "pricing_db_drill_recovery", "delivery_db_drill_recovery",
                "communications_db_drill_recovery", "keycloak_db_drill_recovery",
            )
            self.assertEqual(exit_code, 2)
            self.assertEqual(report.overall_status, VerificationStatus.BLOCKED)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8"))["overall_status"], "BLOCKED")
            self.assertIn("Live restored database consistency checks", report.unverified_items)

    def test_mode_b_does_not_print_rejected_connection_values(self):
        runner = RecoveryVerificationRunner(mode="operator-checkpoint")
        with redirect_stdout(StringIO()) as console:
            exit_code, _ = runner.run_mode_b_operator_checkpoint(
                "postgres://fixture:synthetic-secret@localhost/accounts_db",
                "pricing_db_drill_recovery", "delivery_db_drill_recovery",
                "communications_db_drill_recovery", "keycloak_db_drill_recovery",
            )
        self.assertEqual(exit_code, 1)
        self.assertNotIn("synthetic-secret", console.getvalue())

    @patch("tests.recovery.postgres_checkpoint.subprocess.run")
    def test_database_observations_keep_the_full_checkpoint_blocked(self, run):
        targets = {f"{name}_target": target.database for name, target in TARGETS.items()}
        ports = {f"RECOVERY_{name.upper()}_PORT": str(15432 + index)
                 for index, name in enumerate(TARGETS)}

        def execute(command, **kwargs):
            database = next(arg.removeprefix("--dbname=") for arg in command if arg.startswith("--dbname="))
            checks = next(target.checks for target in TARGETS.values() if target.database == database)
            self.assertIn("--host=127.0.0.1", command)
            self.assertIn("--no-psqlrc", command)
            self.assertIn("REPEATABLE READ READ ONLY", kwargs["input"])
            self.assertNotIn("PGHOSTADDR", kwargs["env"])
            self.assertNotIn("PGOPTIONS", kwargs["env"])
            return subprocess.CompletedProcess(command, 0, database + "|on\n" + "1|0\n" * len(checks), "")

        run.side_effect = execute
        runner = RecoveryVerificationRunner(mode="operator-checkpoint")
        with patch.dict(os.environ, {**ports, "PGHOSTADDR": "192.0.2.10", "PGOPTIONS": "local fixture"}):
            exit_code, report = runner.run_mode_b_operator_checkpoint(**targets, check_postgres=True)

        self.assertEqual(exit_code, 2)
        self.assertEqual(report.overall_status, VerificationStatus.BLOCKED)
        self.assertEqual(run.call_count, 5)
        self.assertEqual(len(report.invariants), 6)
        self.assertTrue(all(result.status == VerificationStatus.PASS for result in report.invariants))
        self.assertEqual(report.metadata.restored_databases, list(targets.values()))
        self.assertIsNone(report.metadata.observed_rpo_seconds)
        self.assertIn("Kafka checkpoint replay and private proof content and access", report.unverified_items)

    @patch("tests.recovery.postgres_checkpoint.subprocess.run")
    def test_database_violation_and_unavailable_target_are_reported_separately(self, run):
        targets = {f"{name}_target": target.database for name, target in TARGETS.items()}
        ports = {f"RECOVERY_{name.upper()}_PORT": "15432" for name in TARGETS}
        run.side_effect = [
            subprocess.CompletedProcess([], 0, "accounts_db_drill_recovery|on\n3|1\n", ""),
            subprocess.CompletedProcess([], 2, "", "fixture diagnostic that must stay private"),
            subprocess.CompletedProcess([], 0, "delivery_db_drill_recovery|on\n0|0\n0|0\n", ""),
            subprocess.CompletedProcess([], 0, "communications_db_drill_recovery|on\n0|0\n", ""),
            subprocess.CompletedProcess([], 0, "keycloak_db_drill_recovery|on\n1|0\n", ""),
        ]
        runner = RecoveryVerificationRunner(mode="operator-checkpoint")
        with patch.dict(os.environ, ports), redirect_stdout(StringIO()) as console:
            exit_code, report = runner.run_mode_b_operator_checkpoint(**targets, check_postgres=True)
        self.assertEqual(exit_code, 1)
        self.assertEqual(report.invariants[0].violations_count, 1)
        self.assertNotIn("pricing_db_drill_recovery", report.metadata.restored_databases)
        self.assertNotIn("fixture diagnostic", console.getvalue())

    @patch("tests.recovery.postgres_checkpoint.subprocess.run")
    def test_refuses_database_mismatch_in_response(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, "accounts_db|on\n1|0\n", "")
        with self.assertRaises(CheckpointUnavailable):
            query_target("accounts", 15432, "accounts_app")

    def test_sanitization_never_leaks_secrets(self):
        """Security test: verifies that passwords, tokens, and secret keys are never included in evidence."""
        with tempfile.TemporaryDirectory() as td:
            json_out = Path(td) / "report.json"
            runner = RecoveryVerificationRunner(
                mode="offline",
                output_json=str(json_out),
            )
            runner.run_mode_a_offline()
            content = json_out.read_text(encoding="utf-8")

            forbidden_patterns = [
                "password",
                "secret_key",
                "client_secret",
                "Bearer ey",
                "token=",
            ]
            for pat in forbidden_patterns:
                self.assertNotIn(pat, content.lower())


if __name__ == "__main__":
    unittest.main()
