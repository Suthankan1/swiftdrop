# SwiftDrop Platform — Automated End-to-End Testing Suite (N10-QA-02)

## Overview

This directory provides automated end-to-end acceptance journeys covering the full SwiftDrop parcel lifecycle, addressing **GitHub Issue #157 (`[N10-QA-02] Automate customer booking, courier completion and live tracking journeys`)**.

### Primary Journey Tested

```
Customer Auth -> Valid Quote -> Confirmed Booking (Idempotent) -> Dispatcher Assignment ->
Courier Status Progression (CREATED -> PICKED_UP -> IN_TRANSIT -> OUT_FOR_DELIVERY) ->
Mandatory Proof Capture -> Terminal Delivery Completion -> Live SSE Updates & Reconnect Refetch ->
Authorized PDF Receipt Download
```

Negative security tests verify:
- Expired quote rejection (422 Unprocessable Entity)
- Stale state version rejection (409 Conflict)
- Unauthorized courier proof upload rejection (403 Forbidden)
- Cross-customer access rejection (403/404 IDOR protection)

## Directory Layout

```
tests/e2e/
├── README.md                              # This documentation
├── __init__.py                            # Package init
├── test_customer_courier_journey.py      # In-process journey and security fixtures
├── run_customer_courier_e2e.py            # Fixture runner and machine-readable results
└── reports/
    └── customer_courier_e2e_results.json  # Machine-readable sanitized audit report
```

In addition, frontend browser/DOM acceptance journeys are located at:
`frontend/src/test/e2e/customerCourierJourneys.test.tsx` (executed via Vitest).

## Execution Instructions

### 1. Python In-Process Journey Runner

```bash
# Discover and run unit tests
python3 -m unittest discover tests/e2e

# Run the in-process fixtures and write their JSON report
python3 tests/e2e/run_customer_courier_e2e.py

# Require the actual HTTP journey against an authorized disposable local stack
SWIFTDROP_LIVE_E2E=1 python3 tests/e2e/run_customer_courier_e2e.py --strict-live
```

### 2. Frontend React / Vitest Acceptance Journeys

```bash
cd frontend
npm test -- src/test/e2e/customerCourierJourneys.test.tsx --run
```

## Runtime Modes

- **Standalone harness (default).** Runs in-process booking, assignment, lifecycle, authorization and tracking fixtures. The report records `STANDALONE_HARNESS` even if local services are listening. Successful fixture assertions are listed in `passedChecks` and their criteria carry a fixture label.
- **Live HTTP suite (explicit opt-in).** The existing live suite uses the gateway on port 8080 and Keycloak on port 8090. A standard local profile also exposes Accounts on 8081, Pricing on 8082 and Delivery on 8083. Use the disposable local profile. The suite provisions synthetic identities, restores the frontend client grant setting and retires the test identities. Keep any business fixtures inside that disposable profile.

The strict runner returns success only after both named live tests execute and pass with zero skips and the report records the setup, parcel lifecycle, authorization and identity cleanup checkpoints. Missing opt-in, unavailable dependencies, skipped setup, zero tests or missing checkpoints return a nonzero exit. Inspect `requestedMode`, `executionMode`, `outcome`, `setupStatus`, `missingChecks` and `missingCheckpoints` in the report. A blocked or failed live run does not fall back to the fixture suite.

Live HTTP coverage here includes role-bound setup, booking, assignment, guarded transitions, proof, public tracking, receipt, history and route authorization. Set `SWIFTDROP_LIVE_ASSISTANT=1` when the disposable profile includes the assistant and a public status check is required. Browser SSE, broker receipt and provider logout have separate verification.
