#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Azure K3s — Kubernetes Secrets Provisioner (Demo / Evaluation)
# Canonical Reference: docs/deployment/OPTIONAL_AZURE_K3S_SPENDING_AUTHORIZATION.md
# Invariant: Zero hardcoded passwords in repo; refuses local k3d context;
#            provisions all secrets required by swiftdrop, data, messaging,
#            identity, and monitoring Helm charts.
# ==============================================================================
set -euo pipefail

usage() {
  cat << 'USAGE'
Usage: create-azure-secrets.sh [--tls-cert <fullchain.pem> --tls-key <privkey.pem>] [--with-monitoring]

Provisions all required external Kubernetes Secrets on the active Azure K3s
kubeconfig (opened via setup-kube-access.sh). Passwords are read from environment
variables if provided or generated cryptographically per run via openssl.
USAGE
}

TLS_CERT_PATH="${TLS_CERT_PATH:-}"
TLS_KEY_PATH="${TLS_KEY_PATH:-}"
WITH_MONITORING="${WITH_MONITORING:-false}"
WITH_AI_ASSISTANT="${WITH_AI_ASSISTANT:-false}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tls-cert)
      TLS_CERT_PATH="${2:-}"
      shift 2
      ;;
    --tls-key)
      TLS_KEY_PATH="${2:-}"
      shift 2
      ;;
    --with-monitoring)
      WITH_MONITORING=true
      shift
      ;;
    --with-ai-assistant)
      WITH_AI_ASSISTANT=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

for cmd in kubectl openssl; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "ERROR: Required command '${cmd}' not found." >&2
    exit 1
  fi
done

ACTIVE_CONTEXT="$(kubectl config current-context 2>/dev/null || echo "")"
if [[ -z "${ACTIVE_CONTEXT}" || "${ACTIVE_CONTEXT}" == *"k3d-"* || "${ACTIVE_CONTEXT}" == *"swiftdrop-local"* ]]; then
  echo "ERROR: Refusing to run against local/empty context '${ACTIVE_CONTEXT}'." >&2
  echo "Connect via './scripts/setup-kube-access.sh connect' and export KUBECONFIG=~/.kube/config-swiftdrop-azure first." >&2
  exit 1
fi

echo "================================================================================"
echo "          SWIFTDROP AZURE K3S KUBERNETES SECRETS PROVISIONER                    "
echo "================================================================================"
echo "Target kube-context: ${ACTIVE_CONTEXT}"

gen_secret() {
  openssl rand -hex 24
}

upsert_secret() {
  local ns="$1"
  local name="$2"
  shift 2
  kubectl get namespace "${ns}" >/dev/null 2>&1 || kubectl create namespace "${ns}" >/dev/null
  kubectl create secret generic "${name}" -n "${ns}" "$@" \
    --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  echo "✓ Secret '${name}' applied in '${ns}'."
}

ACCOUNTS_DB_PASSWORD="${ACCOUNTS_DB_PASSWORD:-$(gen_secret)}"
POSTGRES_SUPER_PASSWORD="${POSTGRES_PASSWORD:-$(gen_secret)}"
PRICING_DB_PASSWORD="${PRICING_DB_PASSWORD:-$(gen_secret)}"
DELIVERY_DB_PASSWORD="${DELIVERY_DB_PASSWORD:-$(gen_secret)}"
COMMUNICATIONS_DB_PASSWORD="${COMMUNICATIONS_DB_PASSWORD:-$(gen_secret)}"
KEYCLOAK_DB_PASSWORD="${KEYCLOAK_DB_PASSWORD:-$(gen_secret)}"
MINIO_ACCESS_KEY="${MINIO_ROOT_USER:-swiftdrop_storage_admin}"
MINIO_SECRET_KEY="${MINIO_ROOT_PASSWORD:-$(gen_secret)}"
DELIVERY_CLIENT_SECRET="${DELIVERY_CLIENT_SECRET:-$(gen_secret)}"
COMMUNICATIONS_CLIENT_SECRET="${COMMUNICATIONS_CLIENT_SECRET:-$(gen_secret)}"
GRAPHQL_CLIENT_SECRET="${GRAPHQL_CLIENT_SECRET:-$(gen_secret)}"
WEBHOOK_ENCRYPTION_KEY="${WEBHOOK_ENCRYPTION_KEY:-$(openssl rand -hex 32)}"
KEYCLOAK_ADMIN_USER="${KEYCLOAK_ADMIN_USER:-admin}"
KEYCLOAK_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-$(gen_secret)}"

# 1. swiftdrop-data
upsert_secret swiftdrop-data accounts-db-credentials \
  --from-literal=POSTGRES_USER="accounts_app" \
  --from-literal=POSTGRES_PASSWORD="${ACCOUNTS_DB_PASSWORD}" \
  --from-literal=POSTGRES_DB="accounts_db"

upsert_secret swiftdrop-data business-db-credentials \
  --from-literal=POSTGRES_USER="postgres" \
  --from-literal=POSTGRES_PASSWORD="${POSTGRES_SUPER_PASSWORD}" \
  --from-literal=POSTGRES_DB="postgres" \
  --from-literal=PRICING_DB_PASSWORD="${PRICING_DB_PASSWORD}" \
  --from-literal=DELIVERY_DB_PASSWORD="${DELIVERY_DB_PASSWORD}" \
  --from-literal=COMMUNICATIONS_DB_PASSWORD="${COMMUNICATIONS_DB_PASSWORD}"

upsert_secret swiftdrop-data keycloak-db-credentials \
  --from-literal=POSTGRES_USER="keycloak" \
  --from-literal=POSTGRES_PASSWORD="${KEYCLOAK_DB_PASSWORD}" \
  --from-literal=POSTGRES_DB="keycloak_db"

# 2. swiftdrop-messaging
upsert_secret swiftdrop-messaging swiftdrop-minio-secret \
  --from-literal=accesskey="${MINIO_ACCESS_KEY}" \
  --from-literal=secretkey="${MINIO_SECRET_KEY}"

# 3. swiftdrop-apps
upsert_secret swiftdrop-apps accounts-db-secret \
  --from-literal=username="accounts_app" \
  --from-literal=password="${ACCOUNTS_DB_PASSWORD}"

upsert_secret swiftdrop-apps pricing-db-secret \
  --from-literal=username="pricing_app" \
  --from-literal=password="${PRICING_DB_PASSWORD}"

upsert_secret swiftdrop-apps delivery-db-secret \
  --from-literal=username="delivery_app" \
  --from-literal=password="${DELIVERY_DB_PASSWORD}"

upsert_secret swiftdrop-apps communications-db-secret \
  --from-literal=username="communications_app" \
  --from-literal=password="${COMMUNICATIONS_DB_PASSWORD}"

upsert_secret swiftdrop-apps swiftdrop-minio-secret \
  --from-literal=accesskey="${MINIO_ACCESS_KEY}" \
  --from-literal=secretkey="${MINIO_SECRET_KEY}"

upsert_secret swiftdrop-apps swiftdrop-internal-client-secret \
  --from-literal=delivery-client-secret="${DELIVERY_CLIENT_SECRET}" \
  --from-literal=communications-client-secret="${COMMUNICATIONS_CLIENT_SECRET}" \
  --from-literal=graphql-client-secret="${GRAPHQL_CLIENT_SECRET}"

upsert_secret swiftdrop-apps accounts-idp-admin-secret \
  --from-literal=username="${KEYCLOAK_ADMIN_USER}" \
  --from-literal=password="${KEYCLOAK_ADMIN_PASSWORD}"

upsert_secret swiftdrop-apps communications-webhook-key \
  --from-literal=encryption-key="${WEBHOOK_ENCRYPTION_KEY}"

# Internal gRPC TLS bundle (PKCS#8 key + multi-SAN certificate)
GRPC_TLS_DIR="$(mktemp -d)"
trap 'rm -rf "${GRPC_TLS_DIR}"' EXIT
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -keyout "${GRPC_TLS_DIR}/ca.key" -out "${GRPC_TLS_DIR}/ca.crt" \
  -subj "/CN=SwiftDrop Internal gRPC CA" 2>/dev/null
openssl genrsa -out "${GRPC_TLS_DIR}/server.rsa.key" 2048 2>/dev/null
openssl pkcs8 -topk8 -nocrypt -in "${GRPC_TLS_DIR}/server.rsa.key" -out "${GRPC_TLS_DIR}/server.key"
cat > "${GRPC_TLS_DIR}/grpc-san.cnf" << 'GRPC_EOF'
[req]
distinguished_name = dn
req_extensions = req_ext
prompt = no
[dn]
CN = swiftdrop-grpc
[req_ext]
subjectAltName = @alt_names
[alt_names]
DNS.1 = accounts-service
DNS.2 = pricing-service
DNS.3 = delivery-service
DNS.4 = accounts-service.swiftdrop-apps.svc.cluster.local
DNS.5 = pricing-service.swiftdrop-apps.svc.cluster.local
DNS.6 = delivery-service.swiftdrop-apps.svc.cluster.local
DNS.7 = localhost
IP.1 = 127.0.0.1
GRPC_EOF
openssl req -new -key "${GRPC_TLS_DIR}/server.key" -out "${GRPC_TLS_DIR}/server.csr" -config "${GRPC_TLS_DIR}/grpc-san.cnf" 2>/dev/null
openssl x509 -req -in "${GRPC_TLS_DIR}/server.csr" -CA "${GRPC_TLS_DIR}/ca.crt" -CAkey "${GRPC_TLS_DIR}/ca.key" -CAcreateserial \
  -out "${GRPC_TLS_DIR}/server.crt" -days 365 -extensions req_ext -extfile "${GRPC_TLS_DIR}/grpc-san.cnf" 2>/dev/null
upsert_secret swiftdrop-apps swiftdrop-grpc-tls \
  --from-file=ca.crt="${GRPC_TLS_DIR}/ca.crt" \
  --from-file=server.crt="${GRPC_TLS_DIR}/server.crt" \
  --from-file=server.key="${GRPC_TLS_DIR}/server.key"

# 4. swiftdrop-identity
upsert_secret swiftdrop-identity keycloak-admin-secret \
  --from-literal=admin-username="${KEYCLOAK_ADMIN_USER}" \
  --from-literal=admin-password="${KEYCLOAK_ADMIN_PASSWORD}"

upsert_secret swiftdrop-identity keycloak-db-secret \
  --from-literal=username="keycloak" \
  --from-literal=password="${KEYCLOAK_DB_PASSWORD}"

upsert_secret swiftdrop-identity swiftdrop-internal-client-secret \
  --from-literal=delivery-client-secret="${DELIVERY_CLIENT_SECRET}" \
  --from-literal=communications-client-secret="${COMMUNICATIONS_CLIENT_SECRET}" \
  --from-literal=graphql-client-secret="${GRAPHQL_CLIENT_SECRET}"

upsert_secret swiftdrop-identity swiftdrop-google-oidc-secret \
  --from-literal=client-id="${GOOGLE_CLIENT_ID:-disabled-placeholder}" \
  --from-literal=client-secret="${GOOGLE_CLIENT_SECRET:-disabled-placeholder}"

upsert_secret swiftdrop-identity swiftdrop-smtp-secret \
  --from-literal=host="${SMTP_HOST:-mailpit.swiftdrop-messaging.svc.cluster.local}" \
  --from-literal=port="${SMTP_PORT:-1025}" \
  --from-literal=username="${SMTP_USER:-}" \
  --from-literal=password="${SMTP_PASSWORD:-}" \
  --from-literal=from="${SMTP_FROM:-no-reply@swiftdrop.test}" \
  --from-literal=auth="${SMTP_AUTH:-false}" \
  --from-literal=ssl="${SMTP_SSL:-false}" \
  --from-literal=starttls="${SMTP_STARTTLS:-false}"

# 5. Optional TLS Secret injection
if [[ -n "${TLS_CERT_PATH}" && -n "${TLS_KEY_PATH}" ]]; then
  if [[ ! -f "${TLS_CERT_PATH}" || ! -f "${TLS_KEY_PATH}" ]]; then
    echo "ERROR: TLS cert or key file not found." >&2
    exit 1
  fi
  for ns in swiftdrop-apps swiftdrop-identity; do
    kubectl create secret tls swiftdrop-tls-cert \
      --namespace "${ns}" \
      --cert="${TLS_CERT_PATH}" \
      --key="${TLS_KEY_PATH}" \
      --dry-run=client -o yaml | kubectl apply -f - >/dev/null
    echo "✓ TLS secret 'swiftdrop-tls-cert' applied in '${ns}'."
  done
else
  echo "NOTE: --tls-cert / --tls-key not provided; ensure 'swiftdrop-tls-cert' is created in swiftdrop-apps and swiftdrop-identity before deploying."
fi

# 6. Optional Monitoring Admin Secret
if [[ "${WITH_MONITORING}" == "true" ]]; then
  GRAFANA_ADMIN_PASSWORD="${GRAFANA_ADMIN_PASSWORD:-$(gen_secret)}"
  upsert_secret swiftdrop-monitoring grafana-admin-secret \
    --from-literal=admin-user="admin" \
    --from-literal=admin-password="${GRAFANA_ADMIN_PASSWORD}"
fi

# 7. Optional AI Assistant Gemini Secret
if [[ "${WITH_AI_ASSISTANT}" == "true" && -n "${GEMINI_API_KEY:-}" ]]; then
  upsert_secret swiftdrop-apps ai-assistant-gemini \
    --from-literal=api-key="${GEMINI_API_KEY}"
fi

echo "================================================================================"
echo "✓ Azure Kubernetes secrets provisioned successfully (no secrets printed)."
echo "================================================================================"
