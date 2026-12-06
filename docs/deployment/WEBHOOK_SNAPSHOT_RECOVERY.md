# Legacy webhook snapshot inventory

The Communications owner and platform operator use this check to determine whether the selected environment has webhook jobs without their originating event snapshot. Delivery and Communications owners review the disposition together. [Event contract](../../contracts/events/parcel.status.changed.v1.schema.json)

## Count missing snapshots

Use an approved read-only connection to the Communications database after migrations V5 and V6. Confirm the environment and candidate revision with the operator. Keep connection information in the operator’s existing credential channel.

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';

SELECT status,
       count(*) AS jobs,
       count(*) FILTER (WHERE event_snapshot IS NULL OR event_snapshot !~ '[^[:space:]]') AS missing_snapshot,
       count(*) FILTER (WHERE status = 'FAILED' AND next_attempt_at IS NULL
                         AND lease_token IS NULL
                         AND (event_snapshot IS NULL OR event_snapshot !~ '[^[:space:]]')) AS missing_and_unscheduled
FROM public.webhook_deliveries
GROUP BY status
ORDER BY status;

COMMIT;
```

Record the run time, application revision, sanitized environment label and aggregate results. No rows means the table is empty. A zero missing count means this check found no null or whitespace-only snapshots. Validate populated snapshots separately with the Communications event decoder and the v1 contract. The unscheduled missing count identifies a subset for operator review. The application derives the recovery reason from the snapshot plus current job state.

## Review each affected job privately

- Match the originating event using its event ID, parcel ID, merchant ID and aggregate version. Accept only an authorized immutable source, such as a retained canonical Kafka event or Delivery outbox archive. Keep the mapping and source evidence within the owner’s approved environment.
- Require a single match that satisfies the v1 schema. Keep the job and its attempts on hold if the canonical fact is missing, ambiguous, invalid or outside the retention boundary. Record the reviewer, hold age and reconsideration condition in the operator’s private record.
- Reconcile eligible, recovered, invalid and held totals before any batch can be approved. Any later repair needs an approved, service-owned transaction that is repeatable, preserves the original job identity and attempts, and makes a validated job eligible once. Verify that two applications produce the same result and that a mismatched event stays held.
- Share sanitized totals and dispositions. Keep payloads, destination URLs, signing material, credentials and row identifiers in their authorized systems.
