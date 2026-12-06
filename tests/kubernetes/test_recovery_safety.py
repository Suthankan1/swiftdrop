"""
SwiftDrop Disaster Recovery, Backup Integrity & State Safety Tests (Issue #167)
Validates non-destructive safeguards, target database isolation, cryptographic
backup checksum verification, RPO/RTO calculation logic, and P09A handoff completeness.
"""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
RECOVERY_DIR = REPO_ROOT / "platform" / "kubernetes" / "recovery"

BACKUP_POSTGRES = RECOVERY_DIR / "backup-postgres.sh"
BACKUP_MINIO = RECOVERY_DIR / "backup-minio.sh"
BACKUP_KAFKA = RECOVERY_DIR / "backup-kafka-checkpoint.sh"
VERIFY_BACKUP = RECOVERY_DIR / "verify-backup.sh"
RESTORE_ISOLATED = RECOVERY_DIR / "restore-isolated.sh"
MEASURE_SCRIPT = RECOVERY_DIR / "measure-recovery.sh"
P09A_HANDOFF = RECOVERY_DIR / "p09a-handoff.sh"


class TestRecoverySafety(unittest.TestCase):
    """Verifies that state recovery scripts enforce strict data protection and isolation."""

    def test_scripts_prohibit_destructive_pvc_deletion(self):
        """Scans all recovery scripts for prohibited blanket delete commands."""
        prohibited = [
            "kubectl delete pvc --all",
            "kubectl delete namespace swiftdrop-data",
            "docker compose down -v",
            "rm -rf ~/.swiftdrop"
        ]
        for script in RECOVERY_DIR.glob("*.sh"):
            content = script.read_text(encoding="utf-8")
            for cmd in prohibited:
                self.assertNotIn(cmd, content, f"Found dangerous command '{cmd}' in {script.name}")

    def test_restore_rejects_empty_or_live_target_suffix(self):
        """Negative test: restore script refuses to restore when target suffix would overwrite live database."""
        proc = subprocess.run(
            [str(RESTORE_ISOLATED), "--backup-dir", "/tmp", "--target-suffix", ""],
            capture_output=True, text=True
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("FATAL", proc.stderr + proc.stdout)

    def test_restore_rejects_wrong_kubernetes_context(self):
        """Negative test: restore script refuses to run against non-approved contexts."""
        proc = subprocess.run(
            [str(RESTORE_ISOLATED), "--backup-dir", "/tmp", "--context", "minikube"],
            capture_output=True, text=True
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("k3d-swiftdrop-local", proc.stderr + proc.stdout)

    def run_restore_with_stubbed_cluster(self, outcome):
        with tempfile.TemporaryDirectory() as temp_dir:
            fixture = Path(temp_dir)
            scripts = fixture / "platform" / "kubernetes" / "recovery"
            scripts.mkdir(parents=True)
            restore = scripts / RESTORE_ISOLATED.name
            shutil.copy(RESTORE_ISOLATED, restore)

            verifier = scripts / VERIFY_BACKUP.name
            verifier.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            verifier.chmod(0o700)

            fixture_bin = fixture / "bin"
            fixture_bin.mkdir()
            kubectl = fixture_bin / "kubectl"
            kubectl.write_text(
                '''#!/bin/sh
printf '%s\n' "$*" >> "$RESTORE_FIXTURE_CALLS"
case "$*" in
    *" pg_restore "*)
        cat >/dev/null
        if [ "$RESTORE_FIXTURE_OUTCOME" = restore_error ]; then exit 17; fi
        ;;
    *"FROM pg_catalog.pg_database"*)
        if [ "$RESTORE_FIXTURE_OUTCOME" = existing_target ]; then
            case "$*" in *keycloak_db_drill_recovery*) echo 1; exit 0 ;; esac
        fi
        echo 0
        ;;
    *"FROM information_schema.tables"*)
        if [ "$RESTORE_FIXTURE_OUTCOME" = query_error ]; then exit 18; fi
        if [ "$RESTORE_FIXTURE_OUTCOME" = no_tables ]; then
            echo 0
        else
            echo 3
        fi
        ;;
    *"SELECT count("*)
        case "$*" in
            *account_profiles*) echo 0 ;;
            *) echo 2 ;;
        esac
        ;;
esac
''', encoding="utf-8")
            kubectl.chmod(0o700)
            archive = fixture / "archive"
            archive.mkdir()
            for db in ("accounts", "delivery", "pricing", "communications", "keycloak"):
                (archive / f"{db}_db.dump").write_bytes(b"PGDMP synthetic fixture")
            trace = fixture / "calls"
            env = dict(os.environ, PATH=f"{fixture_bin}{os.pathsep}{os.environ['PATH']}",
                       RESTORE_FIXTURE_OUTCOME=outcome, RESTORE_FIXTURE_CALLS=str(trace))
            proc = subprocess.run([str(restore), "--backup-dir", str(archive), "--keep-target"],
                                  capture_output=True, text=True, env=env, timeout=10)
            return proc, trace.read_text(encoding="utf-8")

    def test_restore_fails_closed_on_database_restore_or_verification_failure(self):
        for outcome in ("restore_error", "query_error", "no_tables"):
            with self.subTest(outcome=outcome):
                proc, calls = self.run_restore_with_stubbed_cluster(outcome)
                self.assertNotEqual(proc.returncode, 0)
                self.assertNotIn("DRILL COMPLETED", proc.stdout)
                self.assertNotIn('CREATE DATABASE "pricing_db_drill_recovery"', calls)
                self.assertIn("accounts_db_drill_recovery", proc.stdout + proc.stderr)

    def test_restore_preserves_an_occupied_target_before_creating_any_database(self):
        proc, calls = self.run_restore_with_stubbed_cluster("existing_target")
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("keycloak_db_drill_recovery", proc.stderr)
        self.assertIn("Choose an unused suffix", proc.stderr)
        self.assertEqual(calls.count("FROM pg_catalog.pg_database"), 5)
        self.assertNotIn("CREATE DATABASE", calls)
        self.assertNotIn("DROP DATABASE", calls)
        self.assertNotIn("pg_restore", calls)

    def test_restore_copies_all_databases_and_reports_a_database_only_result(self):
        proc, calls = self.run_restore_with_stubbed_cluster("ok")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls.count("pg_restore"), 5)
        self.assertEqual(calls.count("--exit-on-error"), 5)
        self.assertEqual(calls.count("--single-transaction"), 5)
        self.assertIn("0 records in 'account_profiles'", proc.stdout)
        self.assertIn("ISOLATED DATABASE RESTORE CHECKS PASSED", proc.stdout)
        self.assertNotIn("Zero silent parcel drops", proc.stdout)

    def test_verify_backup_rejects_missing_directory(self):
        """Negative test: verify-backup fails closed when directory does not exist."""
        proc = subprocess.run(
            [str(VERIFY_BACKUP), "--backup-dir", "/nonexistent/backup/dir"],
            capture_output=True, text=True
        )
        self.assertNotEqual(proc.returncode, 0)

    def test_measure_recovery_rpo_rto_calculation(self):
        """Verifies that measure-recovery.sh computes correct RPO/RTO seconds and reports unapproved status."""
        timestamps = {
            "last_consistent_checkpoint_at": "2026-10-28T05:00:00Z",
            "failure_detected_at": "2026-10-28T05:05:00Z",
            "recovery_started_at": "2026-10-28T05:06:00Z",
            "restore_completed_at": "2026-10-28T05:08:00Z",
            "application_readiness_at": "2026-10-28T05:09:30Z",
            "business_verification_completed_at": "2026-10-28T05:10:00Z"
        }
        with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as tf:
            json.dump(timestamps, tf)
            tf_path = tf.name

        out_report = tf_path + ".report.json"
        try:
            proc = subprocess.run(
                [str(MEASURE_SCRIPT), "--timestamps", tf_path, "--output", out_report],
                capture_output=True, text=True
            )
            self.assertEqual(proc.returncode, 0, f"Measure script failed:\n{proc.stderr}\n{proc.stdout}")
            self.assertIn("300 seconds", proc.stdout)  # 5 min RPO
            self.assertIn("240 seconds", proc.stdout)  # 4 min RTO
            self.assertIn("NOT APPROVED", proc.stdout)

            with open(out_report, "r", encoding="utf-8") as rf:
                report = json.load(rf)
            self.assertEqual(report["rpo"]["observed_seconds"], 300)
            self.assertEqual(report["rto"]["observed_seconds"], 240)
            self.assertIn("NOT APPROVED", report["rpo"]["status"])
        finally:
            Path(tf_path).unlink()
            if Path(out_report).is_file():
                Path(out_report).unlink()

    def test_database_restore_and_capture_time_do_not_measure_recovery(self):
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "capture.json"
            timestamps = Path(directory) / "timeline.json"
            output = Path(directory) / "report.json"
            capture_time = "2026-10-28T05:00:00Z"
            manifest.write_text(json.dumps({
                "capture_started_at": capture_time,
                "last_consistent_checkpoint_at": capture_time,
            }))
            timestamps.write_text(json.dumps({
                "failure_detected_at": "2026-10-28T05:05:00Z",
                "restore_completed_at": "2026-10-28T05:08:00Z",
                "application_readiness_at": "2026-10-28T05:09:00Z",
            }))

            result = subprocess.run(
                [str(MEASURE_SCRIPT), "--manifest", str(manifest), "--timestamps",
                 str(timestamps), "--output", str(output)],
                capture_output=True, text=True,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(output.read_text())
            self.assertIsNone(report["rpo"]["observed_seconds"])
            self.assertIsNone(report["rto"]["observed_seconds"])
            self.assertIsNone(report["timestamps"]["last_consistent_checkpoint_at"])
            self.assertEqual(result.stdout.count("UNMEASURED"), 2)

    def test_recovery_rejects_invalid_timeline_without_writing_measurements(self):
        cases = [
            ({"last_consistent_checkpoint_at": "2026-10-28T05:06:00+00:00",
              "failure_detected_at": "2026-10-28T10:35:00+05:30"}, "out of order"),
            ({"failure_detected_at": "2026-10-28T05:05:00Z",
              "application_readiness_at": "2026-10-28T05:07:00Z",
              "business_verification_completed_at": "2026-10-28T05:06:00Z"}, "out of order"),
            ({"failure_detected_at": "2026-10-28T05:05:00"}, "requires a timezone"),
            ({"failure_detected_at": 123}, "Invalid timestamp"),
        ]
        with tempfile.TemporaryDirectory() as directory:
            timestamps = Path(directory) / "timeline.json"
            output = Path(directory) / "report.json"
            for values, diagnostic in cases:
                with self.subTest(values=values):
                    timestamps.write_text(json.dumps(values))
                    result = subprocess.run(
                        [str(MEASURE_SCRIPT), "--timestamps", str(timestamps), "--output", str(output)],
                        capture_output=True, text=True,
                    )
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(diagnostic, result.stderr)
                    self.assertFalse(output.exists())

    def test_p09a_handoff_document_generation(self):
        """Verifies that p09a-handoff.sh generates a structured markdown document for @Sinthuha-n."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md", delete=False) as tf:
            out_md = tf.name

        try:
            proc = subprocess.run(
                [str(P09A_HANDOFF), "--output", out_md],
                capture_output=True, text=True
            )
            self.assertEqual(proc.returncode, 0, f"P09A handoff failed:\n{proc.stderr}\n{proc.stdout}")
            content = Path(out_md).read_text(encoding="utf-8")
            self.assertIn("Issue #168 (P09A)", content)
            self.assertIn("@Sinthuha-n", content)
            self.assertIn("accounts_db_drill_recovery", content)
            self.assertIn("delivery_db_drill_recovery", content)
            self.assertIn("NOT APPROVED", content)
        finally:
            if Path(out_md).is_file():
                Path(out_md).unlink()


if __name__ == "__main__":
    unittest.main()
