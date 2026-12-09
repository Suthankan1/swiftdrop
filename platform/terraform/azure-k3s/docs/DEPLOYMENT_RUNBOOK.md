# SwiftDrop — Azure K3s Operator Deployment Runbook

**Document Status:** PREPARATION COMPLETE — DEPLOYMENT STRICTLY BLOCKED  
**Governing ADR:** [`docs/architecture/adr/ADR-0011-strict-zero-cost-hosting-and-azure-allowlist.md`](../../../../docs/architecture/adr/ADR-0011-strict-zero-cost-hosting-and-azure-allowlist.md)  
**Spending Authorization Reference:** [`docs/deployment/OPTIONAL_AZURE_K3S_SPENDING_AUTHORIZATION.md`](../../../../docs/deployment/OPTIONAL_AZURE_K3S_SPENDING_AUTHORIZATION.md)  
**Release Verification Reference:** [`docs/deployment/N10_P12_RELEASE_VERIFICATION.md`](../../../../docs/deployment/N10_P12_RELEASE_VERIFICATION.md)  

---

> [!IMPORTANT]
> ### HUMAN AUTHORIZATION CHECKPOINT
>
> This runbook documents the future operational execution procedure. **Do NOT execute stages 2 through 7 without explicit multi-signature spending approval recorded in `azure-spending-gate-policy.yaml`.**

---

## Stage 1: Authorization & Preflight

```bash
# 1. Switch to the Azure K3s Terraform directory
cd platform/terraform/azure-k3s

# 2. Verify static policy and contracts
./scripts/validate.sh

# 3. Create operator variable file (from example template)
cp terraform.tfvars.example terraform.tfvars

# 4. Fill approved variables in terraform.tfvars:
#    - subscription_id
#    - operator_ssh_public_key
#    - allowed_ssh_source_cidrs = ["<operator-ip>/32"]
#    - spending_authorization_confirmed = true
#    - approved_budget_usd = 25.00
#    - approval_reference = "ISSUE-178-AUTH-..."

# 5. Execute preflight verification
./scripts/preflight.sh
```

---

## Stage 2: Infrastructure Execution Plan

```bash
# 1. Initialize Terraform with backend disabled
terraform init -backend=false -input=false -lockfile=readonly

# 2. Generate execution plan
terraform plan -out=tfplan -input=false

# 3. Inspect planned resources (Must show exactly 10 Azure resources):
#    - azurerm_resource_group
#    - azurerm_virtual_network
#    - azurerm_subnet
#    - azurerm_public_ip
#    - azurerm_network_security_group
#    - azurerm_network_interface
#    - azurerm_network_interface_security_group_association
#    - azurerm_managed_disk
#    - azurerm_linux_virtual_machine
#    - azurerm_virtual_machine_data_disk_attachment

# 4. Human Go/No-Go Decision Checkpoint
```

---

## Stage 3: Authorized Infrastructure Creation

```bash
# Execute only after team review and go/no-go sign-off
terraform apply -input=false tfplan
rm -f tfplan

# Capture allocated public IP and VM name
PUBLIC_IP=$(terraform output -raw public_ip)
VM_NAME=$(terraform output -raw vm_name)
echo "Deployed Host Public IP: $PUBLIC_IP"
```

---

## Stage 4: Cloud & K3s Cluster Verification

```bash
# 1. Verify Azure cloud resource status
./scripts/verify-azure-readiness.sh

# 2. Verify K3s cluster, storage mount, and node readiness via SSH
./scripts/verify-k3s-readiness.sh ~/.ssh/swiftdrop-azure-k3s swiftdropadmin

# 3. Verify DNS resolution
dig +short demo.swiftdrop.net
```

---

## Stage 5: Application Deployment & Secret Injection

```bash
# 1. Establish secure Kubernetes administration access via SSH port forwarding
# NOTE: Kubernetes API port 6443 is strictly blocked from the public internet by NSG Rule 4000.
# Do NOT attempt to expose port 6443 publicly or edit kubeconfig to point to PUBLIC_IP.
# Instead, connect via authenticated SSH local port-forwarding:
./scripts/setup-kube-access.sh connect --key ~/.ssh/swiftdrop-azure-k3s

# Alternatively, manual access lifecycle:
# a. Download kubeconfig and lock permissions to 0600
# ssh -i ~/.ssh/swiftdrop-azure-k3s swiftdropadmin@${PUBLIC_IP} "sudo cat /etc/rancher/k3s/k3s.yaml" > ~/.kube/config-swiftdrop-azure
# chmod 600 ~/.kube/config-swiftdrop-azure
# b. Open background SSH tunnel (127.0.0.1:6443 -> remote 127.0.0.1:6443)
# ssh -f -N -M -S /tmp/swiftdrop-azure-k8s-tunnel.sock -L 6443:127.0.0.1:6443 -i ~/.ssh/swiftdrop-azure-k3s swiftdropadmin@${PUBLIC_IP}
# c. Export environment variable
export KUBECONFIG=~/.kube/config-swiftdrop-azure

# 2. Create core application and infrastructure namespaces
kubectl create namespace swiftdrop-apps
kubectl create namespace swiftdrop-identity
kubectl create namespace swiftdrop-data
kubectl create namespace swiftdrop-messaging
kubectl create namespace swiftdrop-monitoring

# 3. Inject application and infrastructure secrets across namespaces
# (Zero secrets in Terraform state — injected directly into cluster)
#
# Recommended Automated Flow (generates internal gRPC TLS certs, client secrets,
# and provisions all required secrets across namespaces without shell history leaks):
#   # Option A (Let's Encrypt HTTPS for <PUBLIC_IP>.sslip.io, requires enable_http_port_80 = true):
#   ./scripts/issue-letsencrypt-cert.sh --host "${PUBLIC_IP}.sslip.io" --email "<operator-email>"
#   ./scripts/create-azure-secrets.sh
#
#   # Option B (Self-signed quick test or BYOC certificate):
#   ./scripts/create-azure-secrets.sh --tls-cert /path/to/fullchain.pem --tls-key /path/to/privkey.pem
#
# Manual Equivalent (DB usernames MUST match init-scripts-configmap.yaml: *_app and keycloak):

# a. Namespace: swiftdrop-data (Stateful PostgreSQL credentials)
kubectl create secret generic accounts-db-credentials \
  --namespace swiftdrop-data \
  --from-literal=POSTGRES_USER=accounts_app \
  --from-literal=POSTGRES_PASSWORD='<accounts-db-password>' \
  --from-literal=POSTGRES_DB=accounts_db

kubectl create secret generic business-db-credentials \
  --namespace swiftdrop-data \
  --from-literal=POSTGRES_USER=postgres \
  --from-literal=POSTGRES_PASSWORD='<postgres-super-password>' \
  --from-literal=POSTGRES_DB=postgres \
  --from-literal=PRICING_DB_PASSWORD='<pricing-db-password>' \
  --from-literal=DELIVERY_DB_PASSWORD='<delivery-db-password>' \
  --from-literal=COMMUNICATIONS_DB_PASSWORD='<communications-db-password>'

kubectl create secret generic keycloak-db-credentials \
  --namespace swiftdrop-data \
  --from-literal=POSTGRES_USER=keycloak \
  --from-literal=POSTGRES_PASSWORD='<keycloak-db-password>' \
  --from-literal=POSTGRES_DB=keycloak_db

# b. Namespace: swiftdrop-messaging (MinIO private S3 root credentials)
kubectl create secret generic swiftdrop-minio-secret \
  --namespace swiftdrop-messaging \
  --from-literal=accesskey=swiftdrop_storage_admin \
  --from-literal=secretkey='<minio-secret-key>'

# c. Namespace: swiftdrop-apps (Service-level DB, S3, internal client, webhook, and TLS secrets)
kubectl create secret generic accounts-db-secret \
  --namespace swiftdrop-apps \
  --from-literal=username=accounts_app \
  --from-literal=password='<accounts-db-password>'

kubectl create secret generic pricing-db-secret \
  --namespace swiftdrop-apps \
  --from-literal=username=pricing_app \
  --from-literal=password='<pricing-db-password>'

kubectl create secret generic delivery-db-secret \
  --namespace swiftdrop-apps \
  --from-literal=username=delivery_app \
  --from-literal=password='<delivery-db-password>'

kubectl create secret generic communications-db-secret \
  --namespace swiftdrop-apps \
  --from-literal=username=communications_app \
  --from-literal=password='<communications-db-password>'

kubectl create secret generic swiftdrop-minio-secret \
  --namespace swiftdrop-apps \
  --from-literal=accesskey=swiftdrop_storage_admin \
  --from-literal=secretkey='<minio-secret-key>'

kubectl create secret generic swiftdrop-internal-client-secret \
  --namespace swiftdrop-apps \
  --from-literal=delivery-client-secret='<delivery-client-secret>'

kubectl create secret generic communications-webhook-key \
  --namespace swiftdrop-apps \
  --from-literal=encryption-key='<32-byte-hex-webhook-key>'

kubectl create secret tls swiftdrop-tls-cert \
  --namespace swiftdrop-apps \
  --cert=/path/to/fullchain.pem \
  --key=/path/to/privkey.pem

# d. Namespace: swiftdrop-identity (Keycloak bootstrap, DB, OIDC, SMTP, and TLS secrets)
kubectl create secret generic keycloak-admin-secret \
  --namespace swiftdrop-identity \
  --from-literal=admin-username=admin \
  --from-literal=admin-password='<keycloak-admin-password>'

kubectl create secret generic keycloak-db-secret \
  --namespace swiftdrop-identity \
  --from-literal=username=keycloak \
  --from-literal=password='<keycloak-db-password>'

kubectl create secret generic swiftdrop-internal-client-secret \
  --namespace swiftdrop-identity \
  --from-literal=delivery-client-secret='<delivery-client-secret>'

kubectl create secret generic swiftdrop-google-oidc-secret \
  --namespace swiftdrop-identity \
  --from-literal=client-id='<google-client-id-or-placeholder>' \
  --from-literal=client-secret='<google-client-secret-or-placeholder>'

kubectl create secret generic swiftdrop-smtp-secret \
  --namespace swiftdrop-identity \
  --from-literal=host=mailpit.swiftdrop-messaging.svc.cluster.local \
  --from-literal=port=1025 \
  --from-literal=username='' \
  --from-literal=password='' \
  --from-literal=from=no-reply@swiftdrop.test \
  --from-literal=auth=false \
  --from-literal=ssl=false \
  --from-literal=starttls=false

kubectl create secret tls swiftdrop-tls-cert \
  --namespace swiftdrop-identity \
  --cert=/path/to/fullchain.pem \
  --key=/path/to/privkey.pem

# 4. Deploy Persistent Data Layer
helm upgrade --install swiftdrop-data ../../kubernetes/helm/swiftdrop-data \
  --namespace swiftdrop-data \
  --values ../../kubernetes/helm/swiftdrop-data/values.yaml \
  --values ../../kubernetes/helm/environments/azure-k3s/data-values.yaml

# 5. Deploy Messaging Layer (Kafka KRaft & MinIO)
helm upgrade --install swiftdrop-messaging ../../kubernetes/helm/swiftdrop-messaging \
  --namespace swiftdrop-messaging \
  --values ../../kubernetes/helm/swiftdrop-messaging/values.yaml \
  --values ../../kubernetes/helm/environments/azure-k3s/messaging-values.yaml

# 6. Deploy Application & Identity Services
# Note: On the 8 GiB Standard_B2s_v2 profile, skip Step 7 (swiftdrop-monitoring) to preserve RAM headroom.
# For free wildcard DNS (sslip.io) same-origin demo without a custom domain, pass the latest main commit tag:
#   DEMO_HOST="${PUBLIC_IP}.sslip.io"
#   IMAGE_TAG="<merged-main-short-sha>"
#   --set ingress.host="${DEMO_HOST}" \
#   --set ingress.subdomains.enabled=false \
#   --set apiGateway.config.keycloakIssuerUri="https://${DEMO_HOST}/realms/swiftdrop" \
#   --set apiGateway.config.corsAllowedOrigin="https://${DEMO_HOST}" \
#   --set accounts.config.keycloakIssuerUri="https://${DEMO_HOST}/realms/swiftdrop" \
#   --set pricing.config.keycloakIssuerUri="https://${DEMO_HOST}/realms/swiftdrop" \
#   --set delivery.config.keycloakIssuerUri="https://${DEMO_HOST}/realms/swiftdrop" \
#   --set communications.config.keycloakIssuerUri="https://${DEMO_HOST}/realms/swiftdrop" \
#   --set graphql.config.keycloakIssuerUri="https://${DEMO_HOST}/realms/swiftdrop" \
#   --set keycloak.config.hostname="https://${DEMO_HOST}" \
#   --set frontend.image.tag="${IMAGE_TAG}" --set frontend.image.digest="" \
#   --set apiGateway.image.tag="${IMAGE_TAG}" --set apiGateway.image.digest="" \
#   --set accounts.image.tag="${IMAGE_TAG}" --set accounts.image.digest="" \
#   --set pricing.image.tag="${IMAGE_TAG}" --set pricing.image.digest="" \
#   --set delivery.image.tag="${IMAGE_TAG}" --set delivery.image.digest="" \
#   --set communications.image.tag="${IMAGE_TAG}" --set communications.image.digest="" \
#   --set graphql.image.tag="${IMAGE_TAG}" --set graphql.image.digest="" \
#   --set keycloak.image.tag="${IMAGE_TAG}" --set keycloak.image.digest=""
helm upgrade --install swiftdrop ../../kubernetes/helm/swiftdrop \
  --namespace swiftdrop-apps \
  --values ../../kubernetes/helm/swiftdrop/values.yaml \
  --values ../../kubernetes/helm/environments/azure-k3s/swiftdrop-values.yaml

# 7. Deploy Observability & Monitoring (Optional — omit on 8 GiB Standard_B2s_v2; requires 16 GiB VM)
helm upgrade --install swiftdrop-monitoring ../../kubernetes/helm/swiftdrop-monitoring \
  --namespace swiftdrop-monitoring \
  --values ../../kubernetes/helm/swiftdrop-monitoring/values.yaml \
  --values ../../kubernetes/helm/environments/azure-k3s/monitoring-values.yaml

# 8. Wait for Pod Readiness
kubectl wait --for=condition=Ready pods --all -A --timeout=300s
```

---

## Stage 6: Application Smoke Testing

Execute the authoritative end-to-end acceptance suite against the live Azure FQDN:

1. **Keycloak Authentication:** Authenticate as customer, merchant, courier, dispatcher, and administrator via `https://auth.demo.swiftdrop.net`.
2. **Customer Booking:** Request pricing quote and generate parcel booking.
3. **Dispatch & Assignment:** Reassign booking to courier in dispatcher dashboard.
4. **Courier Lifecycle:** Update status to `PICKED_UP`, `IN_TRANSIT`, `DELIVERED`.
5. **Live Parcel Tracking:** Connect via SSE on `https://demo.swiftdrop.net/track/<trackingNumber>`.
6. **Proof of Delivery Storage:** Verify photo upload persists in MinIO.
7. **GraphQL Composite Queries:** Query courier and customer order statistics via `https://api.demo.swiftdrop.net/graphql`.

---

## Stage 7: Deallocation, Tear-Down, & Billable Verification

Immediately after evaluation completion, deallocate or destroy resources:

```bash
# Terminate active SSH administration tunnel
./scripts/setup-kube-access.sh stop

# Option A: Temporary Deallocation (Retains data disk, stops compute billing)
az vm deallocate --resource-group "rg-swiftdrop-demo" --name "$VM_NAME"

# Option B: Complete Infrastructure Destruction
# NOTE: azurerm_managed_disk.data has lifecycle { prevent_destroy = true } to guard against
# accidental loss of PostgreSQL, Kafka, and MinIO persistent state.
# For deliberate decommissioning:
# 1. Take a disk snapshot:
az snapshot create --resource-group "rg-swiftdrop-demo" --source "disk-swiftdrop-data-demo" --name "snapshot-swiftdrop-data-final"
# 2. Update storage.tf to set prevent_destroy = false with peer approval
# 3. Destroy infrastructure:
terraform destroy -input=false

# Verify zero billable resources remain in the resource group
az resource list --resource-group "rg-swiftdrop-demo" -o table
```
