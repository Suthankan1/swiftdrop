#!/usr/bin/env bash
# ==============================================================================
# SwiftDrop Azure K3s — TLS Certificate Provisioner (Let's Encrypt / Self-Signed)
# Canonical Reference: docs/deployment/OPTIONAL_AZURE_K3S_SPENDING_AUTHORIZATION.md
# Invariant: Refuses local k3d context; populates swiftdrop-tls-cert in both
#            swiftdrop-apps and swiftdrop-identity namespaces.
# ==============================================================================
set -euo pipefail

usage() {
  cat << 'USAGE'
Usage:
  issue-letsencrypt-cert.sh --host <FQDN> --email <EMAIL> [--staging]
  issue-letsencrypt-cert.sh --host <FQDN> --self-signed

Provisions Kubernetes TLS secret 'swiftdrop-tls-cert' in both 'swiftdrop-apps'
and 'swiftdrop-identity'. Default mode installs cert-manager (if missing) and
issues a Let's Encrypt HTTP-01 certificate via Traefik ingress (requires
enable_http_port_80 = true in Terraform).
USAGE
}

HOST=""
EMAIL=""
STAGING="false"
SELF_SIGNED="false"
CERT_MANAGER_VERSION="${CERT_MANAGER_VERSION:-v1.16.2}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      HOST="${2:-}"
      shift 2
      ;;
    --email)
      EMAIL="${2:-}"
      shift 2
      ;;
    --staging)
      STAGING="true"
      shift
      ;;
    --self-signed)
      SELF_SIGNED="true"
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

if [[ -z "${HOST}" ]]; then
  echo "ERROR: --host <FQDN> is required (e.g. 20.1.2.3.sslip.io)." >&2
  exit 1
fi

for cmd in kubectl openssl; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "ERROR: Required command '${cmd}' not found." >&2
    exit 1
  fi
done

ACTIVE_CONTEXT="$(kubectl config current-context 2>/dev/null || echo "")"
if [[ -z "${ACTIVE_CONTEXT}" || "${ACTIVE_CONTEXT}" == *"k3d-"* || "${ACTIVE_CONTEXT}" == *"swiftdrop-local"* ]]; then
  echo "ERROR: Refusing to run against local/empty context '${ACTIVE_CONTEXT}'." >&2
  exit 1
fi

for ns in swiftdrop-apps swiftdrop-identity; do
  kubectl get namespace "${ns}" >/dev/null 2>&1 || kubectl create namespace "${ns}" >/dev/null
done

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

if [[ "${SELF_SIGNED}" == "true" ]]; then
  echo "Generating temporary self-signed TLS certificate for '${HOST}'..."
  cat > "${TMP_DIR}/san.cnf" << EOF
[req]
distinguished_name = dn
x509_extensions = v3_ext
prompt = no
[dn]
CN = ${HOST}
[v3_ext]
subjectAltName = @alt_names
[alt_names]
DNS.1 = ${HOST}
EOF
  openssl req -x509 -nodes -newkey rsa:2048 -days 30 \
    -keyout "${TMP_DIR}/tls.key" -out "${TMP_DIR}/tls.crt" \
    -config "${TMP_DIR}/san.cnf" 2>/dev/null
  for ns in swiftdrop-apps swiftdrop-identity; do
    kubectl create secret tls swiftdrop-tls-cert \
      --namespace "${ns}" \
      --cert="${TMP_DIR}/tls.crt" \
      --key="${TMP_DIR}/tls.key" \
      --dry-run=client -o yaml | kubectl apply -f - >/dev/null
    echo "✓ Self-signed TLS secret 'swiftdrop-tls-cert' applied in '${ns}'."
  done
  exit 0
fi

if [[ -z "${EMAIL}" ]]; then
  echo "ERROR: --email <EMAIL> is required for Let's Encrypt issuance (or use --self-signed)." >&2
  exit 1
fi

echo "Ensuring cert-manager ${CERT_MANAGER_VERSION} is installed..."
if ! kubectl get namespace cert-manager >/dev/null 2>&1; then
  kubectl apply -f "https://github.com/cert-manager/cert-manager/releases/download/${CERT_MANAGER_VERSION}/cert-manager.yaml"
fi
kubectl -n cert-manager rollout status deployment/cert-manager --timeout=180s
kubectl -n cert-manager rollout status deployment/cert-manager-webhook --timeout=180s
kubectl -n cert-manager rollout status deployment/cert-manager-cainjector --timeout=180s

ACME_SERVER="https://acme-v02.api.letsencrypt.org/directory"
ISSUER_NAME="letsencrypt-prod"
if [[ "${STAGING}" == "true" ]]; then
  ACME_SERVER="https://acme-staging-v02.api.letsencrypt.org/directory"
  ISSUER_NAME="letsencrypt-staging"
fi

cat << EOF | kubectl apply -f -
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: ${ISSUER_NAME}
spec:
  acme:
    server: ${ACME_SERVER}
    email: ${EMAIL}
    privateKeySecretRef:
      name: ${ISSUER_NAME}-account-key
    solvers:
      - http01:
          ingress:
            ingressClassName: traefik
EOF

cat << EOF | kubectl apply -f -
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: swiftdrop-tls-cert
  namespace: swiftdrop-apps
spec:
  secretName: swiftdrop-tls-cert
  issuerRef:
    name: ${ISSUER_NAME}
    kind: ClusterIssuer
  dnsNames:
    - ${HOST}
EOF

echo "Waiting for Let's Encrypt certificate 'swiftdrop-tls-cert' to become Ready..."
kubectl wait --for=condition=Ready certificate/swiftdrop-tls-cert -n swiftdrop-apps --timeout=240s

kubectl get secret swiftdrop-tls-cert -n swiftdrop-apps -o jsonpath='{.data.tls\.crt}' | base64 -d > "${TMP_DIR}/tls.crt"
kubectl get secret swiftdrop-tls-cert -n swiftdrop-apps -o jsonpath='{.data.tls\.key}' | base64 -d > "${TMP_DIR}/tls.key"

kubectl create secret tls swiftdrop-tls-cert \
  --namespace swiftdrop-identity \
  --cert="${TMP_DIR}/tls.crt" \
  --key="${TMP_DIR}/tls.key" \
  --dry-run=client -o yaml | kubectl apply -f - >/dev/null

echo "✓ Let's Encrypt TLS secret 'swiftdrop-tls-cert' provisioned in swiftdrop-apps and swiftdrop-identity."
