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

    def test_kafka_checkpoint_records_real_observations_and_refuses_incomplete_capture(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            kubectl = root / "kubectl"
            kubectl.write_text("""#!/bin/sh
case "$*" in
    *"kafka-topics.sh"*"--list"*) printf 'parcel.lifecycle.v1\\nparcel.lifecycle.v1.dlt\\n' ;;
    *"kafka-topics.sh"*"--describe"*)
        for topic in parcel.lifecycle.v1 parcel.lifecycle.v1.dlt; do
            printf 'Topic: %s\\tTopicId: id-%s\\tPartitionCount: 3\\tReplicationFactor: 1\\tConfigs: \\n' "$topic" "$topic"
            for partition in 0 1 2; do
                printf '\\tTopic: %s\\tPartition: %s\\tLeader: 1\\tReplicas: 1\\tIsr: 1\\tElr: \\tLastKnownElr: \\n' "$topic" "$partition"
            done
        done ;;
    *"kafka-get-offsets.sh"*"earliest"*)
        printf 'parcel.lifecycle.v1:0:1\\nparcel.lifecycle.v1:1:0\\nparcel.lifecycle.v1:2:0\\n'
        printf 'parcel.lifecycle.v1.dlt:0:0\\nparcel.lifecycle.v1.dlt:1:0\\n'
        if [ "$CHECKPOINT_CONTROL" = missing_partition ]; then
            echo "Skip getting offsets for topic-partition parcel.lifecycle.v1.dlt-2" >&2
        else
            printf 'parcel.lifecycle.v1.dlt:2:0\\n'
        fi ;;
    *"kafka-get-offsets.sh"*"latest"*)
        printf 'parcel.lifecycle.v1:0:4\\nparcel.lifecycle.v1:1:0\\nparcel.lifecycle.v1:2:0\\n'
        printf 'parcel.lifecycle.v1.dlt:0:0\\nparcel.lifecycle.v1.dlt:1:0\\n'
        if [ "$CHECKPOINT_CONTROL" = missing_partition ]; then
            echo "Skip getting offsets for topic-partition parcel.lifecycle.v1.dlt-2" >&2
        else
            printf 'parcel.lifecycle.v1.dlt:2:0\\n'
        fi ;;
    *"kafka-consumer-groups.sh"*)
        if [ "$CHECKPOINT_CONTROL" = malformed ]; then
            printf 'Error: broker query was not executed\\n'
        else
            printf 'GROUP TOPIC PARTITION CURRENT-OFFSET LOG-END-OFFSET LAG CONSUMER-ID HOST CLIENT-ID\\n'
            printf 'reader parcel.lifecycle.v1 0 3 4 1 consumer-private /192.0.2.10 diagnostics-private\\n'
        fi ;;
    *"delivery_db"*) printf '3|2|4\\n' ;;
    *"communications_db"*)
        if [ "$CHECKPOINT_CONTROL" = error ]; then
            echo "synthetic private database diagnostic" >&2
            exit 17
        fi
        printf '2|1|1\\n' ;;
    *) exit 18 ;;
esac
""", encoding="utf-8")
            kubectl.chmod(0o700)
            env = {**os.environ, "PATH": f"{root}{os.pathsep}{os.environ['PATH']}", "CHECKPOINT_CONTROL": "ok"}
            command = [str(BACKUP_KAFKA), "--backup-dir", str(root), "--backup-id", "test-checkpoint"]
            record = root / "test-checkpoint" / "kafka-checkpoint.json"

            result = subprocess.run(command, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            original = record.read_text(encoding="utf-8")
            evidence = json.loads(original)
            self.assertEqual(len(evidence["kafka_partition_offsets"]), 6)
            self.assertEqual(evidence["kafka_partition_offsets"][0], {
                "topic": "parcel.lifecycle.v1", "partition": 0, "earliest_offset": 1, "end_offset": 4,
            })
            self.assertEqual(evidence["kafka_consumer_offsets"], [{
                "group": "reader", "topic": "parcel.lifecycle.v1", "partition": 0, "committed_offset": 3,
            }])
            self.assertEqual(evidence["delivery_outbox"]["max_aggregate_version"], 4)
            self.assertEqual(evidence["communications_inbox"]["durable_webhook_deliveries"], 1)
            self.assertNotIn("diagnostics-private", original)
            self.assertEqual(record.stat().st_mode & 0o777, 0o600)
            for control in ("error", "malformed", "missing_partition"):
                with self.subTest(control=control):
                    result = subprocess.run(command, env={**env, "CHECKPOINT_CONTROL": control},
                                            capture_output=True, text=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("No checkpoint was recorded", result.stderr)
                    self.assertNotIn("synthetic private database diagnostic", result.stderr)
                    self.assertNotIn("Skip getting offsets", result.stderr)
                    self.assertEqual(record.read_text(encoding="utf-8"), original)

    def test_kafka_checkpoint_rejects_missing_fixture_without_querying_a_cluster(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            result = subprocess.run(
                [str(BACKUP_KAFKA), "--context", "unapproved", "--fixture", str(root / "missing.json"),
                 "--backup-dir", str(root)], capture_output=True, text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("fixture is missing", result.stderr)
            self.assertEqual(list(root.iterdir()), [])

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
