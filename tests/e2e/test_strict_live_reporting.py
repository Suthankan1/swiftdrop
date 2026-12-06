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


class TestStrictLiveReporting(unittest.TestCase):
    def run_report(self, test_case, *, assistant=False):
        with tempfile.TemporaryDirectory() as directory:
            report_file = Path(directory) / "report.json"
            with (
                patch.object(runner, "REPORT_FILE", report_file),
                patch.object(runner, "load_live_case", return_value=test_case),
                patch.dict(runner.os.environ, {"SWIFTDROP_LIVE_E2E": "1", "SWIFTDROP_LIVE_ASSISTANT": "1" if assistant else "0"}),
                redirect_stdout(StringIO()),
                redirect_stderr(StringIO()),
            ):
                status = runner.run_e2e_suite(strict_live=True)
            return status, json.loads(report_file.read_text(encoding="utf-8"))

    def test_skipped_setup_does_not_pass_live(self):
        class SkippedSetup(unittest.TestCase):
            @classmethod
            def setUpClass(cls):
                raise unittest.SkipTest("Synthetic setup skip")

            def test_full_delivery_journey(self):
                self.fail("setup should skip this test")

        status, report = self.run_report(SkippedSetup)
        self.assertEqual(status, 1)
        self.assertEqual(report["outcome"], "BLOCKED")
        self.assertEqual(report["totalTests"], 0)
        self.assertEqual(report["skippedTests"], 1)
        self.assertEqual(report["passedChecks"], [])
        self.assertFalse(report["passed"])

    def test_failed_setup_is_blocked_and_never_runs_fixture_tests(self):
        class OfflineStack(unittest.TestCase):
            @classmethod
            def setUpClass(cls):
                raise ConnectionError("Synthetic unavailable dependency")

            def test_full_delivery_journey(self):
                self.fail("setup should block this test")

        status, report = self.run_report(OfflineStack)
        self.assertEqual(status, 1)
        self.assertEqual(report["setupStatus"], "FAILED")
        self.assertEqual(report["errors"], 1)
        self.assertEqual(report["outcome"], "BLOCKED")

    def test_empty_suite_cannot_pass_live(self):
        status, report = self.run_report(unittest.TestCase)
        self.assertEqual(status, 1)
        self.assertEqual(report["totalTests"], 0)
        self.assertEqual(report["outcome"], "BLOCKED")
        self.assertCountEqual(report["missingChecks"], runner.LIVE_CHECKS)

    def test_complete_synthetic_result_can_pass_the_reporting_guard(self):
        class CompleteResult(unittest.TestCase):
            @classmethod
            def setUpClass(cls):
                cls.checkpoints = {"actor_setup"}

            @classmethod
            def tearDownClass(cls):
                cls.checkpoints.add("identity_cleanup")

            def test_full_delivery_journey(self):
                self.checkpoints.add("parcel_lifecycle")

            def test_access_rules_hold_on_the_real_stack(self):
                self.checkpoints.add("route_authorization")

        status, report = self.run_report(CompleteResult)
        self.assertEqual(status, 0)
        self.assertEqual(report["outcome"], "PASSED")
        self.assertEqual(report["executionMode"], "LIVE_SERVICES")
        self.assertEqual(report["totalTests"], 2)
        self.assertTrue(report["passed"])
        self.assertEqual(report["missingCheckpoints"], [])

    def test_requested_assistant_status_requires_a_separate_checkpoint(self):
        class CoreOnlyResult(unittest.TestCase):
            checkpoints = {"actor_setup", "identity_cleanup", "route_authorization", "parcel_lifecycle"}

            def test_full_delivery_journey(self):
                pass

            def test_access_rules_hold_on_the_real_stack(self):
                pass

        status, report = self.run_report(CoreOnlyResult, assistant=True)
        self.assertEqual(status, 1)
        self.assertTrue(report["assistantStatusRequested"])
        self.assertEqual(report["missingCheckpoints"], ["assistant_status"])

    def test_failed_business_assertion_is_not_a_skipped_setup(self):
        class BusinessFailure(unittest.TestCase):
            checkpoints = {"actor_setup", "identity_cleanup", "route_authorization"}

            def test_full_delivery_journey(self):
                self.fail("Synthetic business failure")

            def test_access_rules_hold_on_the_real_stack(self):
                pass

        status, report = self.run_report(BusinessFailure)
        self.assertEqual(status, 1)
        self.assertEqual(report["outcome"], "FAILED")
        self.assertEqual(report["failures"], 1)
        self.assertEqual(report["missingCheckpoints"], ["parcel_lifecycle"])
        self.assertNotIn("Synthetic business failure", json.dumps(report))

    def test_successful_methods_require_cleanup_evidence(self):
        class MissingCleanup(unittest.TestCase):
            checkpoints = {"actor_setup", "parcel_lifecycle", "route_authorization"}

            def test_full_delivery_journey(self):
                pass

            def test_access_rules_hold_on_the_real_stack(self):
                pass

        status, report = self.run_report(MissingCleanup)
        self.assertEqual(status, 1)
        self.assertEqual(report["missingChecks"], [])
        self.assertEqual(report["missingCheckpoints"], ["identity_cleanup"])
        self.assertEqual(report["outcome"], "BLOCKED")
