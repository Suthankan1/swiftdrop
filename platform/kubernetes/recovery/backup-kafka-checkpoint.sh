#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Platform — Kafka, Outbox & Inbox Checkpoint Capture Tool
# Records active Kafka topics, consumer group partition offsets, and cross-system
# state bindings against Delivery outbox and Communications inbox boundaries.
# Canonical Reference: docs/architecture/BASELINE.md, Issue #167, Issue #168
# ==============================================================================
set -euo pipefail
umask 077

CONTEXT_NAME="k3d-swiftdrop-local"
MESSAGING_NAMESPACE="swiftdrop-messaging"
DATA_NAMESPACE="swiftdrop-data"
BACKUP_ROOT="${HOME}/.swiftdrop/backups"
BACKUP_ID="checkpoint-kafka-$(date +%Y%m%d%H%M%S)"
DRY_RUN=false
FIXTURE_FILE=""

usage() {
  cat << EOF
Usage: $(basename "$0") [OPTIONS]

Options:
  --context <CONTEXT>      Kubernetes context (default: k3d-swiftdrop-local)
  --messaging-ns <NS>      Messaging namespace (default: swiftdrop-messaging)
  --data-ns <NS>           Data namespace (default: swiftdrop-data)
  --backup-dir <DIR>       Destination directory root (default: ~/.swiftdrop/backups)
  --backup-id <ID>         Backup set identifier
  --fixture <FILE>         Simulate checkpoint using test fixture
  --dry-run                Perform syntax checks without capturing checkpoint
  -h, --help               Show this help message
EOF
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --context) CONTEXT_NAME="$2"; shift 2 ;;
    --messaging-ns) MESSAGING_NAMESPACE="$2"; shift 2 ;;
    --data-ns) DATA_NAMESPACE="$2"; shift 2 ;;
    --backup-dir) BACKUP_ROOT="$2"; shift 2 ;;
    --backup-id) BACKUP_ID="$2"; shift 2 ;;
    --fixture) FIXTURE_FILE="$2"; shift 2 ;;
    --dry-run) DRY_RUN=true; shift 1 ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done

DEST_DIR="${BACKUP_ROOT}/${BACKUP_ID}"

if [[ ! "${BACKUP_ID}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "FATAL: Invalid checkpoint ID." >&2
  exit 1
fi

if [[ -n "${FIXTURE_FILE}" && ! -f "${FIXTURE_FILE}" ]]; then
  echo "FATAL: Requested checkpoint fixture is missing." >&2
  exit 1
fi

if [[ -z "${FIXTURE_FILE}" && "${CONTEXT_NAME}" != "k3d-swiftdrop-local" ]]; then
  echo "FATAL: Checkpoint tool strictly restricted to approved context 'k3d-swiftdrop-local'." >&2
  exit 1
fi

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "Dry-run completed. Checkpoint parameters validated."
  exit 0
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/swiftdrop-kafka-checkpoint.XXXXXXXX")"
STAGED_FILE=""
cleanup() {
  rm -rf -- "${WORK_DIR}"
  if [[ -n "${STAGED_FILE}" ]]; then
    rm -f -- "${STAGED_FILE}"
  fi
}
trap cleanup EXIT

kafka_query() {
  local tool="$1"
  shift
  kubectl --context "${CONTEXT_NAME}" --request-timeout=75s exec -n "${MESSAGING_NAMESPACE}" kafka-0 -- \
    "/opt/kafka/bin/${tool}" --bootstrap-server localhost:29092 "$@"
}

database_query() {
  local role="$1"
  local database="$2"
  local query="$3"
  kubectl --context "${CONTEXT_NAME}" --request-timeout=30s exec -n "${DATA_NAMESPACE}" business-postgres-0 -- \
    psql -X -qAt -v ON_ERROR_STOP=1 -U "${role}" -d "${database}" \
    -c "BEGIN READ ONLY; SET LOCAL statement_timeout = '15s'; ${query}; COMMIT;"
}

capture() {
  local label="$1"
  local destination="$2"
  shift 2
  if ! "$@" > "${destination}" 2> "${WORK_DIR}/capture-error"; then
    echo "FATAL: Could not capture ${label}. No checkpoint was recorded." >&2
    exit 1
  fi
}

if [[ -n "${FIXTURE_FILE}" ]]; then
  cp -- "${FIXTURE_FILE}" "${WORK_DIR}/checkpoint.json"
else
  CAPTURE_STARTED="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  LIFECYCLE_TOPICS='parcel\.lifecycle\.v1(\.dlt)?'

  capture "Kafka topics" "${WORK_DIR}/topics" kafka_query kafka-topics.sh --list
  capture "Kafka topic partitions" "${WORK_DIR}/topic-partitions" \
    kafka_query kafka-topics.sh --describe --topic "${LIFECYCLE_TOPICS}"
  capture "Kafka earliest offsets" "${WORK_DIR}/earliest" \
    kafka_query kafka-get-offsets.sh --topic "${LIFECYCLE_TOPICS}" --time earliest
  capture "Kafka end offsets" "${WORK_DIR}/latest" \
    kafka_query kafka-get-offsets.sh --topic "${LIFECYCLE_TOPICS}" --time latest
  capture "Kafka consumer offsets" "${WORK_DIR}/consumers" \
    kafka_query kafka-consumer-groups.sh --all-groups --describe --offsets
  capture "Delivery outbox" "${WORK_DIR}/delivery" database_query delivery_app delivery_db \
    "SELECT count(*), count(*) FILTER (WHERE status = 'PUBLISHED'), coalesce(max(aggregate_version), 0) FROM outbox_events"
  capture "Communications durable state" "${WORK_DIR}/communications" \
    database_query communications_app communications_db \
    "SELECT (SELECT count(*) FROM consumed_events), (SELECT count(*) FROM notifications), (SELECT count(*) FROM webhook_deliveries)"
  CAPTURE_COMPLETED="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

  python3 - "${WORK_DIR}" "${BACKUP_ID}" "${CAPTURE_STARTED}" "${CAPTURE_COMPLETED}" <<'PYTHON'
import json
from pathlib import Path
import sys

work_dir, checkpoint_id, capture_started_at, capture_completed_at = sys.argv[1:]
work = Path(work_dir)
lifecycle = "parcel.lifecycle.v1"
tracked_topics = {lifecycle, lifecycle + ".dlt"}


def read_offsets(filename):
    offsets = {}
    for row in (work / filename).read_text(encoding="utf-8").splitlines():
        topic, partition, offset = row.split(":")
        if topic not in tracked_topics:
            raise ValueError("unexpected topic in partition offsets")
        key = (topic, int(partition))
        position = int(offset)
        if key in offsets or min(key[1], position) < 0:
            raise ValueError("invalid or duplicate partition offset")
        offsets[key] = position
    return offsets


def read_expected_partitions(expected_topics):
    partition_counts = {}
    described = set()
    for row in (work / "topic-partitions").read_text(encoding="utf-8").splitlines():
        if not row.strip():
            continue
        fields = {}
        for segment in row.split("\t"):
            item = segment.strip()
            if not item:
                continue
            if ":" not in item:
                raise ValueError("unexpected topic describe segment")
            key, value = item.split(":", 1)
            fields[key.strip()] = value.strip()
        topic = fields.get("Topic")
        if topic not in expected_topics:
            raise ValueError("unexpected topic in describe output")
        if "PartitionCount" in fields and "Partition" not in fields:
            raw = fields["PartitionCount"]
            if not raw.isascii() or not raw.isdecimal():
                raise ValueError("invalid partition count")
            count = int(raw)
            if count <= 0 or topic in partition_counts:
                raise ValueError("invalid or duplicate topic summary")
            partition_counts[topic] = count
        elif "Partition" in fields and "PartitionCount" not in fields:
            raw = fields["Partition"]
            if not raw.isascii() or not raw.isdecimal():
                raise ValueError("invalid partition index")
            partition = int(raw)
            if partition < 0 or (topic, partition) in described:
                raise ValueError("invalid or duplicate described partition")
            described.add((topic, partition))
        else:
            raise ValueError("unexpected topic describe row")
    if set(partition_counts) != expected_topics:
        raise ValueError("incomplete topic describe summary")
    expected = {
        (topic, partition)
        for topic, count in partition_counts.items()
        for partition in range(count)
    }
    if described != expected:
        raise ValueError("incomplete described partition inventory")
    return expected


def read_consumer_offsets(partitions):
    offsets = {}
    for row in (work / "consumers").read_text(encoding="utf-8").splitlines():
        fields = row.split()
        if not fields or fields[:4] == ["GROUP", "TOPIC", "PARTITION", "CURRENT-OFFSET"]:
            continue
        if len(fields) < 4 or fields[0].rstrip(":").lower() == "error":
            raise ValueError("unexpected consumer offset output")
        if fields[1] not in tracked_topics:
            continue
        group, topic, partition, current, *_ = fields
        key = (group, topic, int(partition))
        if key in offsets or (topic, key[2]) not in partitions:
            raise ValueError("invalid or duplicate consumer partition")
        committed = None if current == "-" else int(current)
        if committed is not None and committed < 0:
            raise ValueError("invalid consumer offset")
        offsets[key] = committed
    return [
        {"group": group, "topic": topic, "partition": partition, "committed_offset": offset}
        for (group, topic, partition), offset in sorted(offsets.items())
    ]


def read_counts(filename):
    values = (work / filename).read_text(encoding="utf-8").strip().split("|")
    if len(values) != 3 or any(not value.isascii() or not value.isdecimal() for value in values):
        raise ValueError("invalid database counts")
    return tuple(map(int, values))


try:
    topics = sorted(set((work / "topics").read_text(encoding="utf-8").splitlines()))
    if lifecycle not in topics:
        raise ValueError("missing lifecycle topic")
    expected_partitions = read_expected_partitions(tracked_topics.intersection(topics))
    earliest, latest = read_offsets("earliest"), read_offsets("latest")
    if (set(earliest) != expected_partitions or set(latest) != expected_partitions
            or any(start > latest[key] for key, start in earliest.items())):
        raise ValueError("incomplete or inconsistent lifecycle offsets")
    partitions = [
        {"topic": topic, "partition": partition, "earliest_offset": earliest[(topic, partition)],
         "end_offset": latest[(topic, partition)]}
        for topic, partition in sorted(earliest)
    ]
    consumer_offsets = read_consumer_offsets(earliest)
    total, published, max_version = read_counts("delivery")
    consumed, notifications, webhooks = read_counts("communications")
    if published > total:
        raise ValueError("impossible Delivery outbox counts")
except (OSError, ValueError):
    sys.exit("FATAL: Invalid or incomplete capture output. No checkpoint was recorded.")

checkpoint = {
    "checkpoint_id": checkpoint_id,
    "timestamp": capture_started_at,
    "capture_completed_at": capture_completed_at,
    "environment": "k3d-swiftdrop-local",
    "consistency_model": "at-least-once-with-idempotent-deduplication",
    "kafka_topics": topics,
    "kafka_partition_offsets": partitions,
    "kafka_consumer_offsets": consumer_offsets,
    "delivery_outbox": {
        "total_events": total,
        "published_events": published,
        "max_aggregate_version": max_version,
    },
    "communications_inbox": {
        "consumed_events": consumed,
        "durable_notifications": notifications,
        "durable_webhook_deliveries": webhooks,
    },
    "invariants": {
        "atomic_cross_system_snapshot": False,
        "requires_idempotent_consumer_replay": True,
    },
}

(work / "checkpoint.json").write_text(json.dumps(checkpoint, indent=2) + "\n", encoding="utf-8")
PYTHON
fi

mkdir -p "${DEST_DIR}"
chmod 700 "${DEST_DIR}"
STAGED_FILE="$(mktemp "${DEST_DIR}/.checkpoint.XXXXXXXX")"
cp -- "${WORK_DIR}/checkpoint.json" "${STAGED_FILE}"
mv -f -- "${STAGED_FILE}" "${DEST_DIR}/kafka-checkpoint.json"
STAGED_FILE=""
if [[ -n "${FIXTURE_FILE}" ]]; then
  echo "Kafka checkpoint fixture staged at ${DEST_DIR}/kafka-checkpoint.json."
else
  echo "Kafka checkpoint recorded at ${DEST_DIR}/kafka-checkpoint.json."
fi
