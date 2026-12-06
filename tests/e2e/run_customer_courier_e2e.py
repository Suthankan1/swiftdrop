#!/usr/bin/env python3
"""Run the customer/courier journey fixtures and report only executed checks."""

import argparse
import json
from pathlib import Path
import re
import sys
import time
import unittest

from test_customer_courier_journey import DiagnosticScrubber, TestCustomerCourierE2EJourneys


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


def run_e2e_suite(strict_live: bool = False) -> int:
    report = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "issue": "GitHub #157 (N10-QA-02)",
        "module": "Platform / Testing",
        "owner": "Sinthuha Nadesan (@Sinthuha-n)",
        "requestedMode": "LIVE_SERVICES" if strict_live else "STANDALONE_HARNESS",
        "executionMode": "NOT_EXECUTED",
        "serviceStatus": {},
        "totalTests": 0,
        "failures": 0,
        "errors": 0,
        "skippedTests": 0,
        "durationSec": 0,
        "passed": False,
        "outcome": "BLOCKED",
        "passedChecks": [],
        "criteriaVerified": [],
    }
    if strict_live:
        reason = "Strict live execution is unavailable through this runner."
        report["reason"] = reason
        print(reason, file=sys.stderr)
        write_report(report)
        return 1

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
