#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Platform — Guarded Isolated State Restoration Tool
# Restores PostgreSQL service databases and Keycloak identity schemas
# into isolated, non-production targets.
# CANONICAL SAFETY RULE: NEVER drops or mutates active live databases or PVCs.
# Canonical Reference: docs/architecture/BASELINE.md, Issue #167, Issue #168
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

CONTEXT_NAME="k3d-swiftdrop-local"
DATA_NAMESPACE="swiftdrop-data"
BACKUP_DIR=""
TARGET_SUFFIX="_drill_recovery"
KEEP_TARGET=false
DRY_RUN=false
FIXTURE_FILE=""

usage() {
  cat << EOF
Usage: $(basename "$0") --backup-dir <DIR> [OPTIONS]

Options:
  --backup-dir <DIR>       Path to verified backup set directory (REQUIRED)
  --context <CONTEXT>      Kubernetes context (default: k3d-swiftdrop-local)
  --target-suffix <SFX>    Isolated database name suffix (default: _drill_recovery)
  --keep-target            Retain isolated target databases after verification (for P09A handoff)
  --fixture <FILE>         Simulate restore verification using test fixture
  --dry-run                Perform preflight safety checks without restoring
  -h, --help               Show this help message
EOF
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-dir) BACKUP_DIR="$2"; shift 2 ;;
    --context) CONTEXT_NAME="$2"; shift 2 ;;
    --target-suffix) TARGET_SUFFIX="$2"; shift 2 ;;
    --keep-target) KEEP_TARGET=true; shift 1 ;;
    --fixture) FIXTURE_FILE="$2"; shift 2 ;;
    --dry-run) DRY_RUN=true; shift 1 ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done

echo "================================================================================"
echo "          SWIFTDROP GUARDED ISOLATED RESTORATION DRILL                         "
echo "================================================================================"
echo "Backup Directory:  ${BACKUP_DIR:-NONE}"
echo "Context:           ${CONTEXT_NAME}"
echo "Data Namespace:    ${DATA_NAMESPACE}"
echo "Target Suffix:     ${TARGET_SUFFIX}"
echo "Keep Target:       ${KEEP_TARGET}"

# 1. Strict Target Isolation Safety Rule
if [[ ! "${TARGET_SUFFIX}" =~ ^_[a-zA-Z0-9_]{1,39}$ ]]; then
  echo "FATAL: Use a target suffix of up to 40 letters, digits or underscores, starting with an underscore." >&2
  exit 1
fi

LIVE_DATABASES=("accounts_db" "pricing_db" "delivery_db" "communications_db" "keycloak_db")
for live_db in "${LIVE_DATABASES[@]}"; do
  if [[ "${live_db}${TARGET_SUFFIX}" == "${live_db}" ]]; then
    echo "FATAL: Target database '${live_db}' is a LIVE OPERATIONAL DATABASE!" >&2
    echo "Restoration directly over live production databases is strictly prohibited." >&2
    exit 1
  fi
done

# 2. Context Safety
if [[ "${DRY_RUN}" != "true" && -z "${FIXTURE_FILE}" ]]; then
  if [[ "${CONTEXT_NAME}" != "k3d-swiftdrop-local" ]]; then
    echo "FATAL: Isolated restore strictly restricted to 'k3d-swiftdrop-local'!" >&2
    exit 1
  fi
fi

if [[ -n "${FIXTURE_FILE}" ]]; then
  if [[ ! -f "${FIXTURE_FILE}" ]]; then
    echo "FATAL: Restore fixture file is missing." >&2
    exit 1
  fi
  echo "--- RUNNING IN FIXTURE MODE (${FIXTURE_FILE}) ---"
  python3 - "${FIXTURE_FILE}" << 'EOF'
import json, sys

with open(sys.argv[1], "r", encoding="utf-8") as f:
    data = json.load(f)

if not data.get("isolated_target", False):
    print("FATAL: Fixture failed to prove target environment is isolated!", file=sys.stderr)
    sys.exit(1)

if not data.get("integrity_verified", False):
    print("FATAL: Fixture indicates integrity or constraint check failure!", file=sys.stderr)
    sys.exit(1)

print("✓ Fixture isolated restore assertions PASSED.")
EOF
  exit 0
fi

if [[ -z "${BACKUP_DIR}" || ! -d "${BACKUP_DIR}" ]]; then
  echo "FATAL: Backup directory missing or invalid: '${BACKUP_DIR}'" >&2
  exit 1
fi

# 3. Verify Backup Integrity First
echo ""
echo "--- 1. PRE-RESTORE BACKUP INTEGRITY VERIFICATION ---"
"${SCRIPT_DIR}/verify-backup.sh" --backup-dir "${BACKUP_DIR}"

if [[ "${DRY_RUN}" == "true" ]]; then
  echo ""
  echo "✓ Dry-run completed. Target isolation and backup verification passed."
  exit 0
fi

echo ""
echo "--- 2. PROVISIONING ISOLATED TARGET DATABASES ---"

# Target databases mapping
# Pod : User : LiveDB : IsolatedDB : CheckTable
MAPPINGS=(
  "accounts-postgres-0:accounts_app:accounts_db:accounts_db${TARGET_SUFFIX}:account_profiles"
  "business-postgres-0:pricing_app:pricing_db:pricing_db${TARGET_SUFFIX}:pricing_zones"
  "business-postgres-0:delivery_app:delivery_db:delivery_db${TARGET_SUFFIX}:parcels"
  "business-postgres-0:communications_app:communications_db:communications_db${TARGET_SUFFIX}:notifications"
  "keycloak-postgres-0:keycloak:keycloak_db:keycloak_db${TARGET_SUFFIX}:keycloak_role"
)

# Check the whole set before creating any database. CREATE DATABASE also refuses an existing name
# if another run provisions it after this preflight.
for entry in "${MAPPINGS[@]}"; do
  IFS=':' read -r pod user live_db iso_db check_table <<< "${entry}"
  if [[ ! -s "${BACKUP_DIR}/${live_db}.dump" ]]; then
    echo "FATAL: The archive for '${live_db}' is missing or empty." >&2
    exit 1
  fi

  if ! TARGET_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${pod}" -- \
    psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres \
    -c "SELECT count(*) FROM pg_catalog.pg_database WHERE datname = '${iso_db}';")"; then
    echo "FATAL: Could not verify availability of '${iso_db}'." >&2
    exit 1
  fi
  if [[ "${TARGET_COUNT}" != "0" ]]; then
    echo "FATAL: Target '${iso_db}' is occupied or could not be verified. Choose an unused suffix." >&2
    exit 1
  fi
done

for entry in "${MAPPINGS[@]}"; do
  IFS=':' read -r pod user live_db iso_db check_table <<< "${entry}"
  DUMP_FILE="${BACKUP_DIR}/${live_db}.dump"

  echo "Provisioning isolated database '${iso_db}' on '${pod}'..."
  kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${pod}" -- \
    psql -X -v ON_ERROR_STOP=1 -U postgres -c "CREATE DATABASE \"${iso_db}\" OWNER \"${user}\";" >/dev/null

  echo "Restoring dump '${live_db}.dump' into '${iso_db}'..."
  if ! kubectl --context "${CONTEXT_NAME}" exec -i -n "${DATA_NAMESPACE}" "${pod}" -- \
    pg_restore -U "${user}" -d "${iso_db}" --no-owner --no-privileges --exit-on-error --single-transaction < "${DUMP_FILE}"; then
    echo "FATAL: Restore failed for '${iso_db}'. Isolated targets are retained for inspection." >&2
    exit 1
  fi

  TABLE_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${pod}" -- \
    psql -X -v ON_ERROR_STOP=1 -U "${user}" -d "${iso_db}" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")"

  if [[ ! "${TABLE_COUNT}" =~ ^[1-9][0-9]*$ ]]; then
    echo "FATAL: No public tables verified in '${iso_db}'." >&2
    exit 1
  fi

  ROW_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${pod}" -- \
    psql -X -v ON_ERROR_STOP=1 -U "${user}" -d "${iso_db}" -tAc "SELECT count(*) FROM \"${check_table}\";")"

  echo "  ✓ Restored '${iso_db}': ${TABLE_COUNT} tables verified, ${ROW_COUNT} records in '${check_table}'."
done

echo ""
echo "--- 3. KEYCLOAK IDENTITY DATA RECOVERY VALIDATION ---"
# Verify Keycloak realm, clients, roles in keycloak_db_drill_recovery
KC_POD="keycloak-postgres-0"
KC_DB="keycloak_db${TARGET_SUFFIX}"
REALM_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${KC_POD}" -- \
  psql -X -v ON_ERROR_STOP=1 -U keycloak -d "${KC_DB}" -tAc "SELECT count(*) FROM realm;")"
CLIENT_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${KC_POD}" -- \
  psql -X -v ON_ERROR_STOP=1 -U keycloak -d "${KC_DB}" -tAc "SELECT count(*) FROM client;")"
ROLE_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${KC_POD}" -- \
  psql -X -v ON_ERROR_STOP=1 -U keycloak -d "${KC_DB}" -tAc "SELECT count(*) FROM keycloak_role;")"
USER_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${KC_POD}" -- \
  psql -X -v ON_ERROR_STOP=1 -U keycloak -d "${KC_DB}" -tAc "SELECT count(*) FROM user_entity;")"

echo "Keycloak Identity Verification in '${KC_DB}':"
echo "  Realms:          ${REALM_COUNT}"
echo "  Clients:         ${CLIENT_COUNT}"
echo "  Roles:           ${ROLE_COUNT}"
echo "  User Accounts:   ${USER_COUNT}"

if [[ "${REALM_COUNT}" -eq 0 || "${CLIENT_COUNT}" -eq 0 || "${ROLE_COUNT}" -eq 0 ]]; then
  echo "FATAL: Keycloak schema checks failed: missing realms, clients or roles." >&2
  exit 1
fi
echo "  ✓ Keycloak realm, client and role tables checked."

echo ""
echo "--- 4. DELIVERY DATABASE ROW COUNTS ---"
# Record populated table counts for the independent application checks.
DELIVERY_DB="delivery_db${TARGET_SUFFIX}"
PARCEL_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" business-postgres-0 -- \
  psql -X -v ON_ERROR_STOP=1 -U delivery_app -d "${DELIVERY_DB}" -tAc "SELECT count(*) FROM parcels;")"
OUTBOX_COUNT="$(kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" business-postgres-0 -- \
  psql -X -v ON_ERROR_STOP=1 -U delivery_app -d "${DELIVERY_DB}" -tAc "SELECT count(*) FROM outbox_events;")"

echo "Delivery Table Counts in '${DELIVERY_DB}':"
echo "  Committed Parcels:  ${PARCEL_COUNT}"
echo "  Outbox Events:      ${OUTBOX_COUNT}"

# Cleanup if not retained for P09A
if [[ "${KEEP_TARGET}" != "true" ]]; then
  echo ""
  echo "--- 5. TEARING DOWN ISOLATED DRILL DATABASES ---"
  for entry in "${MAPPINGS[@]}"; do
    IFS=':' read -r pod user live_db iso_db check_table <<< "${entry}"
    kubectl --context "${CONTEXT_NAME}" exec -n "${DATA_NAMESPACE}" "${pod}" -- \
      psql -X -v ON_ERROR_STOP=1 -U postgres -c "DROP DATABASE IF EXISTS \"${iso_db}\";" >/dev/null
    echo "  ✓ Dropped isolated temporary database '${iso_db}'."
  done
else
  echo ""
  echo "--- 5. RETAINING ISOLATED DATABASES FOR ISSUE #168 P09A VERIFICATION ---"
  for entry in "${MAPPINGS[@]}"; do
    IFS=':' read -r pod user live_db iso_db check_table <<< "${entry}"
    echo "  → Preserved '${iso_db}' on pod '${pod}' for @Sinthuha-n application assertions."
  done
fi

echo ""
echo "================================================================================"
echo "✓ ISOLATED DATABASE RESTORE CHECKS PASSED."
echo "Application consistency, proof and Kafka verification are separate operator checkpoints."
echo "================================================================================"
exit 0
