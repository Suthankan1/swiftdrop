#!/usr/bin/env python3
"""Run customer/courier journey checks and report the actual execution mode."""

import argparse
from io import StringIO
import json
import os
from pathlib import Path
import re
import sys
import time
import unittest

if __package__:
    from .test_customer_courier_journey import DiagnosticScrubber, TestCustomerCourierE2EJourneys
else:
    from test_customer_courier_journey import DiagnosticScrubber, TestCustomerCourierE2EJourneys


LIVE_CHECKS = frozenset({"test_full_delivery_journey", "test_access_rules_hold_on_the_real_stack"})
LIVE_CHECKPOINTS = frozenset({"actor_setup", "parcel_lifecycle", "route_authorization", "identity_cleanup"})

REPORT_FILE = Path(__file__).resolve().parent / "reports" / "customer_courier_e2e_results.json"


class JourneyResult(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.passed_checks = []

    def addSuccess(self, test):
        super().addSuccess(test)
        self.passed_checks.append(test.id().rsplit(".", 1)[-1])


def write_report(report: dict) -> None:
    REPORT_FILE.parent.mkdir(parents=True, exist_ok=True)
    text = DiagnosticScrubber.scrub(json.dumps(report, indent=2))
    REPORT_FILE.write_text(text + "\n", encoding="utf-8")
    print(f"Saved journey report to {REPORT_FILE}")


def load_live_case():
    if __package__:
        from .live.test_live_journeys import LiveJourneys
    else:
        from live.test_live_journeys import LiveJourneys

    return LiveJourneys


def run_live_suite(report: dict) -> int:
    if os.environ.get("SWIFTDROP_LIVE_E2E") != "1":
        report["reason"] = "Set SWIFTDROP_LIVE_E2E=1 for an authorized disposable local stack."
        print(report["reason"], file=sys.stderr)
        write_report(report)
        return 1

    assistant_requested = os.environ.get("SWIFTDROP_LIVE_ASSISTANT") == "1"
    required_checkpoints = LIVE_CHECKPOINTS
    if assistant_requested:
        required_checkpoints = required_checkpoints | {"assistant_status"}
    test_case = load_live_case()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(test_case)
    started = time.monotonic()
    # Live failures may contain response details. Publish only check identifiers and outcomes.
    result = unittest.TextTestRunner(stream=StringIO(), resultclass=JourneyResult).run(suite)
    checkpoints = getattr(test_case, "checkpoints", set())
    setup_passed = "actor_setup" in checkpoints
    passed = (
        result.wasSuccessful()
        and not result.skipped
        and LIVE_CHECKS.issubset(result.passed_checks)
        and required_checkpoints.issubset(checkpoints)
    )
    outcome = "BLOCKED"
    if passed:
        outcome = "PASSED"
    elif setup_passed and (result.failures or result.errors):
        outcome = "FAILED"

    report.update(
        executionMode="LIVE_SERVICES",
        assistantStatusRequested=assistant_requested,
        serviceStatus=getattr(test_case, "service_status", {}),
        setupStatus="PASSED" if setup_passed else "FAILED",
        totalTests=result.testsRun,
        failures=len(result.failures),
        errors=len(result.errors),
        skippedTests=len(result.skipped),
        durationSec=round(time.monotonic() - started, 3),
        passed=passed,
        outcome=outcome,
        passedChecks=result.passed_checks,
        checkpoints=sorted(checkpoints),
        failedChecks=[test.id() for test, _ in result.failures],
        errorChecks=[test.id() for test, _ in result.errors],
        skippedChecks=[test.id() for test, _ in result.skipped],
        missingChecks=sorted(LIVE_CHECKS.difference(result.passed_checks)),
        missingCheckpoints=sorted(required_checkpoints.difference(checkpoints)),
    )
    print(f"Live journey {report['outcome'].lower()}. Tests executed: {result.testsRun}.")
    write_report(report)
    return 0 if passed else 1


def run_e2e_suite(strict_live: bool = False) -> int:
    report = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "issue": "GitHub #157 (N10-QA-02)",
        "module": "Platform / Testing",
        "owner": "Sinthuha Nadesan (@Sinthuha-n)",
        "requestedMode": "LIVE_SERVICES" if strict_live else "STANDALONE_HARNESS",
        "executionMode": "NOT_EXECUTED",
        "serviceStatus": {},
        "setupStatus": "NOT_EXECUTED",
        "totalTests": 0,
        "failures": 0,
        "errors": 0,
        "skippedTests": 0,
        "durationSec": 0,
        "passed": False,
        "outcome": "BLOCKED",
        "passedChecks": [],
        "checkpoints": [],
        "criteriaVerified": [],
    }
    if strict_live:
        return run_live_suite(report)

    print("Running in-process customer/courier journey fixtures.")
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(TestCustomerCourierE2EJourneys)
    started = time.monotonic()
    result = unittest.TextTestRunner(verbosity=2, resultclass=JourneyResult).run(suite)
    passed = result.testsRun > 0 and result.wasSuccessful() and not result.skipped
    fixture_criteria = sorted({
        f"AC-{number} (fixture)"
        for name in result.passed_checks
        for number in re.findall(r"(?:^|_)ac([0-9]{2})(?=_)", name)
    })
    report.update(
        executionMode="STANDALONE_HARNESS",
        totalTests=result.testsRun,
        failures=len(result.failures),
        errors=len(result.errors),
        skippedTests=len(result.skipped),
        durationSec=round(time.monotonic() - started, 3),
        passed=passed,
        outcome="PASSED" if passed else "FAILED",
        passedChecks=result.passed_checks,
        criteriaVerified=fixture_criteria,
    )
    write_report(report)
    return 0 if passed else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="SwiftDrop customer/courier journey runner")
    parser.add_argument("--strict-live", action="store_true", help="Require real live journey checks")
    args = parser.parse_args()
    sys.exit(run_e2e_suite(strict_live=args.strict_live))
