# SwiftDrop release verification follow-up

**6 December 2026 · HOLD · Free-only scope**

This review tracks the ten remaining core gates against source commit
`59619ec1382a5f10254bdfff1e209e56750960c2`. The source revision is pinned for the local regression. A
deployment image set, an independently witnessed recovery, and promotion authorization are pending.
The release target documented in the repository is the existing `k3d-swiftdrop-local` staging
context. Its loopback API returned connection refused and `k3d cluster list` returned no clusters.
GitHub returned no staging deployment records. The Azure staging workflow's existing SSH deployment
step also failed. [Local staging workflow](../../.github/workflows/staging-promotion.yml) · [Azure staging run](https://github.com/Suthankan1/swiftdrop/actions/runs/47643787780)

## Required gate disposition

| Slice | State | Observed result and remaining work |
|---|---|---|
| 01.3B · Legacy webhook inventory and disposition | Staging pending | [PR #419](https://github.com/Suthankan1/swiftdrop/pull/419) provides the read-only inventory. The previous synthetic inventory passed its empty and populated controls. The selected staging dataset is unavailable. An idempotent snapshot repair and requeue is conditional on affected rows with a unique authoritative event match. |
| 01.4A · Ordered broker retry | Staging pending | [PR #420](https://github.com/Suthankan1/swiftdrop/pull/420) verified a real single-node Kafka process restart and consecutive original, retry and successor offsets. The selected staging broker topology and HTTPS receiver still need a witnessed run. |
| 06.3A · Mobile accessibility | Representative verification pending | Previous Chrome and WebKit fixture runs each completed 245 route and viewport observations, plus 21 Chromium browser-zoom cases. Physical handset and two native screen-reader tasks still need representative access. |
| 09.1A · Backup ownership and recovery objectives | Decision pending | Suthankan1 is the documented operator. Suthankan1 and Sinthuha-n are the ADR decision owners. Current ADR-0012 proposes 300 seconds RPO and 240 seconds RTO. Independent custody, retention, restore access and witnessed adoption are open in the current ADR. [Current ADR](../architecture/adr/ADR-0012-database-recovery-budgets-and-rpo-rto-sla.md) |
| 09.1B · Full isolated recovery | Partial local evidence | Earlier disposable runs restored five PostgreSQL archives and passed six Mode B database checks. [PR #421](https://github.com/Suthankan1/swiftdrop/pull/421) records Kafka checkpoint capture. [PR #422](https://github.com/Suthankan1/swiftdrop/pull/422) protects retained restore targets. A separate disposable MinIO archive round-trip passed its byte and privacy checks. The full staging restore requires the approved independent backup set, restored identity, broker replay, service-boundary checks and witnessed timing. |
| 09.4A · Final security review | Image and review pending | Exact deployed digests and independent acceptance are required. Previous local package and dependency findings belong to their respective source revisions. The official candidate CI run is linked under regression evidence. |
| 09.5A · Google sign-in and logout | Staging pending | Local Keycloak browser OIDC and cross-tab logout have previous evidence. Actual Google brokering requires a registered staging callback and an approved test identity. |
| 09.5B · Merchant HTTPS delivery | Receiver pending | Local durable inbox, SMTP and browser SSE have previous evidence. Signed HTTPS delivery, receiver retry and duplicate handling remain to be verified on an authorized receiver. |
| 10.1A · Final regression and assignment reconciliation | Partial source verification | The source SHA is pinned and all 52 requirement IDs are reconciled below. The eight required runtime image digests and matching staging configuration must be frozen before end-to-end acceptance. |
| 10.2A · Independent release sign-off | Hold | The release record names EricPraveen, Sinthuha-n, Vibhushan-2003 and Harithkeshan as reviewers. Independent review and promotion authorization remain pending for the frozen candidate. [Release verification and reviewer ownership](../deployment/N10_P12_RELEASE_VERIFICATION.md) |

## Regression evidence on the pinned source

| Check | Result |
|---|---|
| Java 21 and Maven | 2,079 passed across the two shared modules and seven applications. One opt-in MinIO case was skipped in the full Delivery run. The focused rerun against disposable MinIO passed both storage adapter cases with zero skips. |
| Frontend | Frozen pnpm 12.11.2 install, 1,409 passing Vitest tests, production build and lint. |
| Contracts | 123 passed. The first attempt lacked Maven cache lock access. The Java 21 rerun with cache access passed all checks. |
| Recovery and Kubernetes | 37 recovery unit tests passed. Kubernetes discovery ran 118 cases with 117 passes and one local promtool-dependent skip. |
| Private proof restore | The disposable MinIO source and target used separate stores and credentials. A 54-byte object was archived and restored with matching SHA-256. Authenticated download returned 200. Anonymous download and listing both returned 403. |
| Assignment reconciliation | All 52 IDs matched the canonical CSV exactly. Prior local evidence remains labeled by its original scope. |

The [main-branch candidate CI run](https://github.com/Suthankan1/swiftdrop/actions/runs/47643662207) built and scanned seven images. The [Communications image job](https://github.com/Suthankan1/swiftdrop/actions/runs/47643662207/job/146063919385) failed during the Maven distribution download before its scan. The image build fix on this branch adds one bounded retry using the same pinned distribution. Shell controls covered initial success, one transient failure and persistent failure. The trusted digest manifest was absent from the candidate CI run.

The issue tracker’s [recorded release decision](https://github.com/Suthankan1/swiftdrop/issues/170#issuecomment-6396581091) requires independent approval. It applies to the historical release review and does not establish approval for this candidate.

## Assignment reconciliation

The requirement identifiers and descriptions come from the [canonical assignment traceability table](../requirements/assignment-traceability.csv). The observations below retain their original local or repository scope. Staging acceptance remains governed by the ten release gates above.

| ID | Requirement | Remaining acceptance | Evidence recorded to date |
|---|---|---|---|
| A01 | Parcel Delivery & Courier Management. Customers and merchants send and track parcels. The dispatcher assigns parcels and the courier updates them. | Prior local or repository evidence | Synthetic customer booking, merchant ordering, dispatch assignment, courier milestones and customer tracking passed on local services. |
| A02 | Printed group size 10. Actual team size 9. | Independent or academic acceptance pending | Repository records nine team members. Formal approval of group size remains with the lecturer. |
| A03 | Printed assignment weightage 20 marks | Independent or academic acceptance pending | Assignment trace records the grading weights. Lecturer confirmation remains external. |
| C01 | Secure signup/login including Login with Google OAuth2 | Additional target or representative verification pending | Local Keycloak PKCE worked in Chrome. Google-brokered login and registration remain open. |
| C02 | Create delivery request: pickup/dropoff and parcel size/weight | Prior local or repository evidence | Real customer booking used validated addresses and parcel measurements. Both browser forms reflow at 320 CSS pixels. |
| C03 | Estimated delivery fee before confirmation | Prior local or repository evidence | Real Pricing returned the booked amount and currency. The owner PDF and machine booking matched them. |
| C04 | Real-time lifecycle Created/Picked Up/In Transit/Out for Delivery/Delivered/Failed | Prior local or repository evidence | Anonymous and authenticated Chrome recovered a missed In Transit event. Failure and lifecycle transitions have separate service tests. |
| C05 | Delivery history and receipt download | Prior local or repository evidence | The actual owner downloaded a private PDF with matching tracking, amount and currency. History and paging passed. |
| C06 | Mobile-friendly public tracking number page | Additional target or representative verification pending | The tracking route fit all seven viewport sizes. Browser reconnect passed locally. Physical and assistive checks remain open. |
| M01 | Registration and administrator approval | Prior local or repository evidence | Synthetic merchant registration and approval passed through Accounts, and the new role was issued. |
| M02 | Secured delivery order API with API keys OR OAuth2 client credentials | Prior local or repository evidence | Real scoped key issue, booking replay, conflict, read denial and revocation passed. The key list omitted plaintext. |
| M03 | Receive status-change webhooks | Additional target or representative verification pending | Real broker delivery and durable Communications job/inbox behavior passed locally. An authorized merchant HTTPS endpoint remains open. |
| M04 | Orders/delivery-state dashboard | Prior local or repository evidence | Live business-scoped paging/search passed and the browser CSV contained the selected page only. |
| R01 | Courier login/authentication | Prior local or repository evidence | Local identity issued a courier role and authenticated APIs. The real two-tab browser identity test used a customer. |
| R02 | View own assigned deliveries for the day | Prior local or repository evidence | The fixture courier read their own assignment and received 403 on the staff workload route. |
| R03 | Update each stage with note/proof e.g. recipient name/photo | Prior local or repository evidence | The assigned courier advanced the parcel, uploaded private proof and supplied the evidence required for delivery. |
| R04 | Mark failure with a reason | Additional target or representative verification pending | A real courier REST journey recorded the permitted reason, preserved terminal state and updated customer history and grouping. The browser failure screen was not exercised. |
| D01 | View unassigned parcels and assign couriers | Prior local or repository evidence | The strict local GraphQL dashboard listed the new unassigned parcel and its zone. A dispatcher then assigned it through REST. |
| D02 | Monitor number of active deliveries per courier | Prior local or repository evidence | The scoped workload returned the expected courier and inline parcel summary. Courier-only access to that endpoint was denied. |
| D03 | Manage users/merchants/zones/pricing | Prior local or repository evidence | Admin list and enrollment workflows passed with actual services. Pricing management retains separate service and UI tests. |
| D04 | Basic deliveries/day and success/failure reports | Additional target or representative verification pending | GraphQL reports and role screens have regression evidence. No complete production reporting dataset was used. |
| S01 | Real-time via WebSockets/SSE/polling (chosen SSE) | Prior local or repository evidence | Kafka-driven browser SSE worked for public and signed-in tracking. One running Delivery replica was used in browser tests. |
| S02 | RBAC Customer/Merchant/Courier/Dispatcher/Admin | Prior local or repository evidence | Actual local route and service checks covered customer, merchant, courier, dispatcher, admin and anonymous denials. |
| S03 | JWT authentication plus OAuth2 social/merchant access | Additional target or representative verification pending | Bearer JWT, local Keycloak OIDC and scoped machine key paths passed. Actual Google broker processing remains open. |
| S04 | At least one asynchronous integration pattern for status notifications/webhooks | Prior local or repository evidence | Actual Kafka acknowledged ordered events, duplicate offsets and durable inbox deduplication. |
| S05 | Notification service consuming events: email or mock SMS | Prior local or repository evidence | One local lifecycle delivered all five emails to Mailpit, backed by durable first-attempt success rows. |
| S06 | Containerized frontend/backend/DB/message broker | Prior local or repository evidence | The disposable stack started with all 15 recorded containers healthy. The final local code composition has a separate package record. |
| S07 | PII safety: validation/hashed passwords/no sensitive logs or errors | Additional target or representative verification pending | Verified URLs and browser evidence omitted credentials, public tracking was redacted, and private proof was denied to unrelated users. Deployed controls still require review. |
| DS01 | Customer/merchant/courier/dispatcher use-case diagrams | Independent or academic acceptance pending | Use-case diagrams were reviewed in the original audit. Formal design submission remains with the team. |
| DS02 | ERD users/roles/merchants/parcels/status history/couriers/zones/pricing | Independent or academic acceptance pending | The audited ERD and service boundaries remain the design evidence. Formal design submission remains with the team. |
| DS03 | Architecture proposal with layers and justification | Independent or academic acceptance pending | Architecture rationale and v1.3 baseline were reviewed in the original audit. Independent acceptance remains open. |
| DS04 | Integration design identifies request/reply/pub-sub/broker and why | Prior local or repository evidence | The design maps REST, gRPC and Kafka usage. Runtime evidence now covers local interactions and event flow. |
| DS05 | Key sequence/activity: delivery create, merchant API, courier notifications, OAuth login | Prior local or repository evidence | Design sequences remain in the audited documentation. Actual login, booking, assignment and notifications have local supplementary evidence. |
| DS06 | Short patterns/principles note: SOLID/DRY/Repository/Strategy/Observer | Independent or academic acceptance pending | Pattern and principle documentation was reviewed in the original audit. Team submission remains external. |
| IM01 | Responsive frontend React/Angular/Vue (chosen React TS Vite) | Additional target or representative verification pending | React production build and 245 Chromium viewport observations passed. One physical device and native assistive tasks remain open. |
| IM02 | Backend core logic in suitable framework (chosen Spring Boot) | Prior local or repository evidence | The combined local Spring Boot and shared modules passed their Maven suites. |
| IM03 | Secure versioned REST or GraphQL with validation/error handling | Prior local or repository evidence | The final local candidate passed 123 contract checks. The approved Admin lists and role responses validated against actual service behavior. |
| IM04 | Broker/status events/notification consumer/retrying merchant webhooks | Additional target or representative verification pending | Kafka ordering, replacement publication, durable inbox and notifications passed. Real merchant HTTPS delivery remains open. |
| IM05 | Live tracking with WebSockets/SSE | Prior local or repository evidence | Public and authorized Chrome SSE, offline catch-up and separate two-listener fanout tests passed locally. |
| IM06 | Exception handling/DRY/env configuration/no hardcoded secrets | Additional target or representative verification pending | Effective scanner controls, safe error tests and scoped dependency fixes have candidate evidence. Deployed policy differs by profile. |
| IM07 | Dockerize all services and docker-compose local orchestration | Additional target or representative verification pending | The real local Compose profile ran healthy and produced live browser and service results. Frozen release image promotion remains open. |
| T01 | Unit/integration tests including event/integration flow | Prior local or repository evidence | 2,052 Java and 1,409 frontend tests passed on the local composition, including real integration infrastructure. |
| T02 | Authorization tests e.g. courier cannot access other courier deliveries | Prior local or repository evidence | Negative tests cover wrong parcel owner, staff method scope, anonymous sensitive reads and machine-key boundaries. |
| T03 | Measurable coverage with results in submission | Independent or academic acceptance pending | Frontend measured 85.64% line and 80.57% branch coverage. JVM reports are generated per module. Formal submission remains with the team. |
| DE01 | Customer login incl Google/create/live tracking; merchant API+webhook; dispatcher/courier; notification | Additional target or representative verification pending | Local role, machine API, tracking and notification flows were rehearsed separately. Google and external receiver evidence plus formal demonstration remain open. |
| DE02 | Architecture/integration/security walkthrough and each member contribution | Independent or academic acceptance pending | The repository contains architecture, integration, and ownership evidence. The team presentation and individual confirmation remain external. |
| B01 | Full Kubernetes: frontend/backends/DB/broker/ConfigMaps/Secrets/Services/Ingress; Helm a plus | Conditional bonus profile | Static Helm and Prometheus rule checks passed in their stated scope. Cluster admission, internal TLS and live private scrapes require an enabled profile. |
| B02 | AI assistant calls backend APIs for tracking/quotes; MCP encouraged | Conditional bonus profile | The optional assistant performed loopback fixture tool calls and the MCP quote persisted in actual local Pricing. No external model profile was enabled. |
| SUB01 | Source repo URL with setup README | Independent or academic acceptance pending | Repository setup documentation exists. Actual source URL submission remains with the team. |
| SUB02 | Design documentation PDF | Independent or academic acceptance pending | Design report materials were inventoried. Formal PDF submission remains with the team. |
| SUB03 | Test reports and coverage summary | Independent or academic acceptance pending | Current combined counts and configured coverage are recorded. Formal submission remains with the team. |
| SUB04 | Contribution sheet listing responsibilities | Independent or academic acceptance pending | Ownership and contribution materials were inventoried previously. Team signatures and submission remain external. |
