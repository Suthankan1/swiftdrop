# First staff assignment release handoff

## Previous Azure Compose release

Read-only inspection on December 5, 2026 identified Compose project `swiftdrop`, source revision `51f56e061d24262c687b4dfd967c6454ff3ff7ee`, and `SWIFTDROP_IMAGE_TAG=51f56e0` in the VM's Compose configuration. The feature branch started at that revision. Recheck the running release before promotion.

| Running component | Image digest |
| --- | --- |
| Frontend | `sha256:85d317f9a5d2672f7aa73aceaa5409337d64cd600889ababba044b01dd6fb5ec` |
| Accounts | `sha256:1aeb331cae3929ab46316260f89eefbe2b6333c7585dc5a7a7542023ceaba52a` |
| Keycloak | `sha256:b0118930a2747110b6583d788f0af9445862df7adc8242bfa88b6b2f1d14bb36` |

## Local verification

Accounts passed 334 unit and HTTP tests and 42 PostgreSQL integration tests.
The frontend passed typecheck, its production build and 1,356 tests. The REST
contract suite passed 23 tests.

An isolated Chrome rehearsal used the deployed Gateway and Keycloak images,
a fresh database, and the candidate Accounts and frontend builds. Cancelling
sent zero assignments. Double confirmation sent one request and opened Staff
details. A simulated identity-provider failure displayed **Assignment unconfirmed**.
Recovery from Users completed the pending audit without resubmitting the assignment.
The legacy manual form also opened its confirmed profile.

A fresh local PKCE login for a converted customer returned only the courier role.
A fixture with an independent customer mapping retained both customer and dispatcher
roles after a fresh login. The Google broker sign-in remains a release check.

## Before merging

- Accounts and identity owners review the additive REST command and recovery behavior. The selected department codes are `FIELD_LOGISTICS`, `DISPATCH_OPERATIONS`, and `PLATFORM_ADMINISTRATION`.
- Using disposable local and Google identities in an approved Google-enabled test environment, compare effective roles immediately after assignment and after fresh sign-in. Record only the resulting application role names and accessible workspace. The existing realm configuration maps Google sign-in to `CUSTOMER` separately from the default role bundle. Resolve any difference from the intended access policy with the identity owner.
- Compare the feature diff with current `origin/main` and the verified VM revision. A successful CI run on `main` triggers the Azure Compose deployment.

## After deployment and rollback

Run `STRICT_HEALTH_CHECK=true ./status.sh` from the deployed Compose directory. Exercise first assignment through the Gateway with a controlled non-production identity, verify the result after fresh sign-in, and check its Accounts audit.

If verification fails, halt assignments and restore the previously verified source, Compose configuration, and image tag. Run the strict health check again and compare the running digests with the recorded baseline. Review staff profiles, reconciliation audit entries, and effective Keycloak roles for every assignment attempted during the rollout. Use authorized reconciliation to resolve outstanding changes.

[Azure Compose deployment workflow](../../.github/workflows/cd-deploy-azure.yml)
