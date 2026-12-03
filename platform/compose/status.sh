#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Platform — Full-Stack Runtime Status Inspector (Issue #141)
# Inspects container lifecycle, memory/CPU usage, and active health probes.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_DIR="${REPO_ROOT}/platform/compose"
COMPOSE_FILE="${COMPOSE_DIR}/compose.yaml"
MODE="supabase"
if [ "${1:-}" = "--local" ]; then
  shift
  MODE="local"
  ENV_FILE="${SWIFTDROP_COMPOSE_ENV_FILE:-${COMPOSE_DIR}/.env.local-postgres}"
  if [ ! -f "${ENV_FILE}" ]; then
    ENV_FILE="${COMPOSE_DIR}/.env"
  fi
  compose() {
    docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" "$@"
  }
elif [ "${1:-}" = "--check" ]; then
  shift
  exec python3 "${SCRIPT_DIR}/supabase.py" check "$@"
else
  if [ "${1:-}" = "--supabase" ]; then shift; fi
  ENV_FILE="${SWIFTDROP_COMPOSE_ENV_FILE:-${COMPOSE_DIR}/.env}"
  compose() {
    docker compose -f "${COMPOSE_FILE}" -f "${COMPOSE_DIR}/compose.supabase.yaml" --env-file "${ENV_FILE}" "$@"
  }
fi

echo "=============================================================================="
echo " SwiftDrop Platform — Runtime Status & Health Audit (Mode: ${MODE})"
echo "=============================================================================="

compose ps -a

echo ""
echo "------------------------------------------------------------------------------"
echo " Container Memory & Resource Consumption (Host Ceiling: ~4.06 GiB)"
echo "------------------------------------------------------------------------------"
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}" \
  $(compose ps -q 2>/dev/null) 2>/dev/null || echo "No running containers found."

echo ""
echo "------------------------------------------------------------------------------"
echo " Endpoint Health Probes Audit"
echo "------------------------------------------------------------------------------"
FAILED_PROBES=0
probe_http() {
  local name="$1"
  local url="$2"
  local expected="${3:-200}"
  local status
  status=$(curl -s -o /dev/null -w "%{http_code}" "$url" 2>/dev/null || echo "000")
  if [ "$status" = "$expected" ]; then
    printf "  %-32s : [PASS] HTTP %s (%s)\n" "$name" "$status" "$url"
  else
    printf "  %-32s : [FAIL] HTTP %s (expected %s) (%s)\n" "$name" "$status" "$expected" "$url"
    FAILED_PROBES=$((FAILED_PROBES + 1))
  fi
}

probe_http "API Gateway Health" "http://127.0.0.1:8080/actuator/health" "200"
probe_http "React SPA Health" "http://127.0.0.1:3000/health" "200"
probe_http "Keycloak OIDC Discovery" "http://127.0.0.1:8090/realms/swiftdrop/.well-known/openid-configuration" "200"
probe_http "Mailpit Readyz Probe" "http://127.0.0.1:8025/api/v1/info" "200"
probe_http "MinIO Live Probe" "http://127.0.0.1:9000/minio/health/live" "200"

# Resolve containers by Compose service so renamed or separately named stacks are inspected correctly.
container_for() {
  local service="$1"
  local id
  id="$(compose ps -q "${service}" 2>/dev/null | head -n 1)"
  if [ -n "${id}" ]; then
    docker inspect -f '{{.Name}}' "${id}" | sed 's#^/##'
  else
    echo "${service}"
  fi
}

probe_container_health() {
  local name="$1"
  local service="$2"
  local container
  container="$(container_for "$service")"
  local state
  state=$(docker inspect -f '{{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container" 2>/dev/null || echo "missing:none")
  if [ "$state" = "running:healthy" ] || [ "$state" = "running:none" ]; then
    printf "  %-32s : [PASS] Container %s (%s)\n" "$name" "$state" "$container"
  else
    printf "  %-32s : [FAIL] Container %s (%s)\n" "$name" "$state" "$container"
    FAILED_PROBES=$((FAILED_PROBES + 1))
  fi
}

echo ""
echo "------------------------------------------------------------------------------"
echo " Internal Backend Microservices Health"
echo "------------------------------------------------------------------------------"
probe_container_health "Accounts Service" "accounts-service"
probe_container_health "Pricing Service" "pricing-service"
probe_container_health "Delivery Service" "delivery-service"
probe_container_health "Communications Service" "communications-service"
probe_container_health "GraphQL Query Service" "graphql-query-service"

echo ""
echo "------------------------------------------------------------------------------"
echo " Logical Database & Infrastructure State"
echo "------------------------------------------------------------------------------"

probe_db() {
  local name="$1"
  local container
  container="$(container_for "$2")"
  local user="$3"
  local db="$4"
  if docker exec "$container" pg_isready -U "$user" -d "$db" >/dev/null 2>&1; then
    printf "  %-32s : [PASS] Database ready (%s on %s)\n" "$name" "$db" "$container"
  else
    printf "  %-32s : [FAIL] Database unreachable (%s on %s)\n" "$name" "$db" "$container"
    FAILED_PROBES=$((FAILED_PROBES + 1))
  fi
}

if [ "${MODE}" = "supabase" ]; then
  python3 "${SCRIPT_DIR}/supabase.py" check
else
  probe_db "Accounts Database" "accounts-postgres" "accounts_app" "accounts_db"
  probe_db "Keycloak Database" "keycloak-postgres" "keycloak" "keycloak_db"
  probe_db "Pricing Database" "business-postgres" "pricing_app" "pricing_db"
  probe_db "Delivery Database" "business-postgres" "delivery_app" "delivery_db"
  probe_db "Communications Database" "business-postgres" "communications_app" "communications_db"
fi

if docker exec "$(container_for kafka)" /opt/kafka/bin/kafka-broker-api-versions.sh --bootstrap-server localhost:9092 >/dev/null 2>&1; then
  printf "  %-32s : [PASS] Broker responsive (PLAINTEXT://kafka:29092)\n" "Kafka KRaft Broker"
else
  printf "  %-32s : [FAIL] Broker unresponsive\n" "Kafka KRaft Broker"
  FAILED_PROBES=$((FAILED_PROBES + 1))
fi

echo "=============================================================================="

if [ "${STRICT_HEALTH_CHECK:-false}" = "true" ] || [ "${1:-}" = "--strict" ]; then
  if [ "$FAILED_PROBES" -gt 0 ]; then
    echo "FATAL: Deployment verification failed on $FAILED_PROBES health probe(s)." >&2
    exit 1
  fi
fi
