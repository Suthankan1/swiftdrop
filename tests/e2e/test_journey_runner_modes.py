from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import run_customer_courier_e2e as runner
else:
    import run_customer_courier_e2e as runner


class TestJourneyRunnerModes(unittest.TestCase):
    def run_report(self, suite, **options):
        with tempfile.TemporaryDirectory() as directory:
            report_file = Path(directory) / "report.json"
            with (
                patch.object(runner, "REPORT_FILE", report_file),
                patch.dict(runner.os.environ, {"SWIFTDROP_LIVE_E2E": "0"}),
                patch.object(runner.unittest.defaultTestLoader, "loadTestsFromTestCase", return_value=suite),
                redirect_stdout(StringIO()),
                redirect_stderr(StringIO()),
            ):
                status = runner.run_e2e_suite(**options)
            return status, json.loads(report_file.read_text(encoding="utf-8"))

    def test_fixture_mode_never_infers_live_from_connectivity(self):
        class SuccessfulFixture(unittest.TestCase):
            def test_ac03_and_ac04_fixture(self):
                pass

        suite = unittest.defaultTestLoader.loadTestsFromTestCase(SuccessfulFixture)
        with patch("socket.create_connection") as connect:
            status, report = self.run_report(suite)

        connect.assert_not_called()
        self.assertEqual(status, 0)
        self.assertEqual(report["requestedMode"], "STANDALONE_HARNESS")
        self.assertEqual(report["executionMode"], "STANDALONE_HARNESS")
        self.assertEqual(report["criteriaVerified"], ["AC-03 (fixture)", "AC-04 (fixture)"])
        self.assertEqual(report["serviceStatus"], {})

    def test_failed_or_skipped_fixture_cases_cannot_claim_passed_criteria(self):
        class MixedFixture(unittest.TestCase):
            def test_ac01_good(self):
                pass

            def test_ac02_failed(self):
                self.fail("synthetic assertion")

            @unittest.skip("synthetic skip")
            def test_ac03_skipped(self):
                pass

        suite = unittest.defaultTestLoader.loadTestsFromTestCase(MixedFixture)
        status, report = self.run_report(suite)

        self.assertEqual(status, 1)
        self.assertEqual(report["outcome"], "FAILED")
        self.assertEqual(report["totalTests"], 3)
        self.assertEqual(report["failures"], 1)
        self.assertEqual(report["skippedTests"], 1)
        self.assertEqual(report["passedChecks"], ["test_ac01_good"])
        self.assertEqual(report["criteriaVerified"], ["AC-01 (fixture)"])

    def test_strict_flag_does_not_run_fixtures(self):
        status, report = self.run_report(unittest.TestSuite(), strict_live=True)
        self.assertEqual(status, 1)
        self.assertEqual(report["requestedMode"], "LIVE_SERVICES")
        self.assertEqual(report["executionMode"], "NOT_EXECUTED")
        self.assertEqual(report["passedChecks"], [])
        self.assertEqual(report["criteriaVerified"], [])
        self.assertEqual(report["totalTests"], 0)
