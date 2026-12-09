#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Platform — Local Development Secret Provisioner (Issue #149 / #154)
# Provisions external Kubernetes Secret objects for local cluster testing.
# Follows platform/compose/.env.example contracts without committing secrets to git.
# ==============================================================================
set -euo pipefail

CONTEXT_NAME="k3d-swiftdrop-local"

echo "================================================================================"
echo "          SWIFTDROP LOCAL KUBERNETES SECRETS PROVISIONER                        "
echo "================================================================================"

create_or_update_secret() {
  local ns="$1"
  local name="$2"
  shift 2
  if kubectl --context "${CONTEXT_NAME}" get secret "${name}" -n "${ns}" >/dev/null 2>&1; then
    kubectl --context "${CONTEXT_NAME}" delete secret "${name}" -n "${ns}" >/dev/null
  fi
  kubectl --context "${CONTEXT_NAME}" create secret generic "${name}" -n "${ns}" "$@" >/dev/null
  echo "✓ Secret '${name}' created in '${ns}'."
}

# --- swiftdrop-data secrets ---
echo "--- 1. PROVISIONING SWIFTDROP-DATA SECRETS ---"
create_or_update_secret swiftdrop-data accounts-db-credentials \
  --from-literal=POSTGRES_USER="${ACCOUNTS_DB_USERNAME:-accounts_app}" \
  --from-literal=POSTGRES_PASSWORD="${ACCOUNTS_DB_PASSWORD:-accounts_dev_password}" \
  --from-literal=POSTGRES_DB="accounts_db"

create_or_update_secret swiftdrop-data business-db-credentials \
  --from-literal=POSTGRES_USER="${POSTGRES_USER:-postgres}" \
  --from-literal=POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-postgres_dev_password}" \
  --from-literal=POSTGRES_DB="${POSTGRES_DB:-postgres}" \
  --from-literal=PRICING_DB_PASSWORD="${PRICING_DB_PASSWORD:-pricing_dev_password}" \
  --from-literal=DELIVERY_DB_PASSWORD="${DELIVERY_DB_PASSWORD:-delivery_dev_password}" \
  --from-literal=COMMUNICATIONS_DB_PASSWORD="${COMMUNICATIONS_DB_PASSWORD:-communications_dev_password}"

create_or_update_secret swiftdrop-data keycloak-db-credentials \
  --from-literal=POSTGRES_USER="${KEYCLOAK_DB_USERNAME:-keycloak}" \
  --from-literal=POSTGRES_PASSWORD="${KEYCLOAK_DB_PASSWORD:-keycloak_dev_password}" \
  --from-literal=POSTGRES_DB="keycloak_db"

# --- swiftdrop-messaging secrets ---
echo ""
echo "--- 2. PROVISIONING SWIFTDROP-MESSAGING SECRETS ---"
create_or_update_secret swiftdrop-messaging swiftdrop-minio-secret \
  --from-literal=accesskey="${MINIO_ROOT_USER:-swiftdrop_storage_admin}" \
  --from-literal=secretkey="${MINIO_ROOT_PASSWORD:-minio_dev_password}"

# --- swiftdrop-apps secrets ---
echo ""
echo "--- 3. PROVISIONING SWIFTDROP-APPS SECRETS ---"
create_or_update_secret swiftdrop-apps accounts-db-secret \
  --from-literal=username="${ACCOUNTS_DB_USERNAME:-accounts_app}" \
  --from-literal=password="${ACCOUNTS_DB_PASSWORD:-accounts_dev_password}"

create_or_update_secret swiftdrop-apps pricing-db-secret \
  --from-literal=username="${PRICING_DB_USERNAME:-pricing_app}" \
  --from-literal=password="${PRICING_DB_PASSWORD:-pricing_dev_password}"

create_or_update_secret swiftdrop-apps delivery-db-secret \
  --from-literal=username="${DELIVERY_DB_USERNAME:-delivery_app}" \
  --from-literal=password="${DELIVERY_DB_PASSWORD:-delivery_dev_password}"

create_or_update_secret swiftdrop-apps communications-db-secret \
  --from-literal=username="${COMMUNICATIONS_DB_USERNAME:-communications_app}" \
  --from-literal=password="${COMMUNICATIONS_DB_PASSWORD:-communications_dev_password}"

create_or_update_secret swiftdrop-apps swiftdrop-minio-secret \
  --from-literal=accesskey="${MINIO_ROOT_USER:-swiftdrop_storage_admin}" \
  --from-literal=secretkey="${MINIO_ROOT_PASSWORD:-minio_dev_password}"

# Generated once per run unless provided; Keycloak and services must receive matching client secrets.
DELIVERY_CLIENT_SECRET="${DELIVERY_CLIENT_SECRET:-$(openssl rand -hex 32)}"
COMMUNICATIONS_CLIENT_SECRET="${COMMUNICATIONS_CLIENT_SECRET:-$(openssl rand -hex 32)}"
GRAPHQL_CLIENT_SECRET="${GRAPHQL_CLIENT_SECRET:-$(openssl rand -hex 32)}"
WEBHOOK_ENCRYPTION_KEY="${WEBHOOK_ENCRYPTION_KEY:-$(openssl rand -hex 32)}"
KEYCLOAK_ADMIN_USER="${KEYCLOAK_ADMIN_USER:-admin}"
KEYCLOAK_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-admin_local_dev}"

create_or_update_secret swiftdrop-apps swiftdrop-internal-client-secret \
  --from-literal=delivery-client-secret="${DELIVERY_CLIENT_SECRET}" \
  --from-literal=communications-client-secret="${COMMUNICATIONS_CLIENT_SECRET}" \
  --from-literal=graphql-client-secret="${GRAPHQL_CLIENT_SECRET}"

create_or_update_secret swiftdrop-apps accounts-idp-admin-secret \
  --from-literal=username="${KEYCLOAK_ADMIN_USER}" \
  --from-literal=password="${KEYCLOAK_ADMIN_PASSWORD}"

create_or_update_secret swiftdrop-apps communications-webhook-key \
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
create_or_update_secret swiftdrop-apps swiftdrop-grpc-tls \
  --from-file=ca.crt="${GRPC_TLS_DIR}/ca.crt" \
  --from-file=server.crt="${GRPC_TLS_DIR}/server.crt" \
  --from-file=server.key="${GRPC_TLS_DIR}/server.key"

# --- swiftdrop-identity secrets ---
echo ""
echo "--- 4. PROVISIONING SWIFTDROP-IDENTITY SECRETS ---"
create_or_update_secret swiftdrop-identity keycloak-admin-secret \
  --from-literal=admin-username="${KEYCLOAK_ADMIN_USER}" \
  --from-literal=admin-password="${KEYCLOAK_ADMIN_PASSWORD}"

create_or_update_secret swiftdrop-identity swiftdrop-internal-client-secret \
  --from-literal=delivery-client-secret="${DELIVERY_CLIENT_SECRET}" \
  --from-literal=communications-client-secret="${COMMUNICATIONS_CLIENT_SECRET}" \
  --from-literal=graphql-client-secret="${GRAPHQL_CLIENT_SECRET}"

create_or_update_secret swiftdrop-identity keycloak-db-secret \
  --from-literal=username="${KEYCLOAK_DB_USERNAME:-keycloak}" \
  --from-literal=password="${KEYCLOAK_DB_PASSWORD:-keycloak_dev_password}"

create_or_update_secret swiftdrop-identity swiftdrop-google-oidc-secret \
  --from-literal=client-id="${GOOGLE_CLIENT_ID:-dummy-client-id}" \
  --from-literal=client-secret="${GOOGLE_CLIENT_SECRET:-dummy-client-secret}"

create_or_update_secret swiftdrop-identity swiftdrop-smtp-secret \
  --from-literal=host="${SMTP_HOST:-mailpit.swiftdrop-messaging.svc.cluster.local}" \
  --from-literal=port="${SMTP_PORT:-1025}" \
  --from-literal=username="${SMTP_USER:-}" \
  --from-literal=password="${SMTP_PASSWORD:-}" \
  --from-literal=from="${SMTP_FROM:-no-reply@swiftdrop.test}" \
  --from-literal=auth="${SMTP_AUTH:-false}" \
  --from-literal=ssl="${SMTP_SSL:-false}" \
  --from-literal=starttls="${SMTP_STARTTLS:-false}"

echo ""
echo "================================================================================"
echo "✓ All required local development Kubernetes secrets provisioned successfully."
echo "================================================================================"
