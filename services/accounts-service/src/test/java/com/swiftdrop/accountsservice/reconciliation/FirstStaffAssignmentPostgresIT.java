package com.swiftdrop.accountsservice.reconciliation;

import com.swiftdrop.accountsservice.identity.TrustedIdentity;
import com.swiftdrop.accountsservice.identity.keycloak.*;
import com.swiftdrop.accountsservice.merchant.MerchantRepository;
import com.swiftdrop.accountsservice.merchant.Merchant;
import com.swiftdrop.accountsservice.profile.AccountProfileRepository;
import com.swiftdrop.accountsservice.staff.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.*;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.*;

@Testcontainers
@SpringBootTest
class FirstStaffAssignmentPostgresIT {
    @Container static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:16-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry config) {
        config.add("spring.datasource.url", postgres::getJdbcUrl);
        config.add("spring.datasource.username", postgres::getUsername);
        config.add("spring.datasource.password", postgres::getPassword);
        config.add("KEYCLOAK_ISSUER_URI", () -> "http://localhost:8090/realms/swiftdrop");
        config.add("KEYCLOAK_JWKS_URI", () -> "http://localhost:8090/realms/swiftdrop/protocol/openid-connect/certs");
        config.add("JWT_AUDIENCE", () -> "swiftdrop-api");
    }

    @Autowired FirstStaffAssignment service;
    @Autowired StaffRoleReconciliationService lifecycle;
    @Autowired com.swiftdrop.accountsservice.grpc.AccountsInternalServiceImpl directory;
    @Autowired ReconciliationRecoveryService recovery;
    @Autowired ReconciliationAuditService audits;
    @Autowired AccountProfileRepository accounts;
    @Autowired org.springframework.transaction.support.TransactionTemplate tx;
    @Autowired StaffProfileRepository staff;
    @Autowired JdbcTemplate sql;
    @MockitoBean KeycloakIdentityAdapter identity;
    @MockitoBean MerchantRepository merchants;
    final TrustedIdentity admin = new TrustedIdentity("admin", "", "", List.of("ADMIN"));
    final String sub = UUID.randomUUID().toString();
    final Set<String> direct = ConcurrentHashMap.newKeySet();
    final AtomicBoolean bundle = new AtomicBoolean(true);
    UUID id;

    @BeforeEach void registeredCustomer() {
        tx.executeWithoutResult(status -> accounts.insertIfAbsent(sub, "test@example.test", "Test"));
        id = accounts.findByKeycloakSub(sub).orElseThrow().getId();
        when(identity.getUserIdentity(sub)).thenReturn(Optional.of(new KeycloakUserIdentity(sub, "", "", true)));
        when(identity.getUserRoles(sub)).thenAnswer(call -> Set.copyOf(direct));
        when(identity.getEffectiveRoles(sub)).thenAnswer(call -> {
            Set<String> roles = new HashSet<>(direct);
            if (bundle.get()) roles.add("CUSTOMER");
            return roles;
        });
        when(identity.hasDefaultRoles(sub)).thenAnswer(call -> bundle.get());
        doAnswer(call -> { bundle.set(false); return null; }).when(identity).removeDefaultRoles(sub);
        when(identity.grantRole(eq(sub), anyString())).thenAnswer(call -> {
            direct.add(call.getArgument(1)); return null;
        });
        when(identity.revokeRole(eq(sub), anyString())).thenAnswer(call -> {
            direct.remove(call.getArgument(1, String.class)); return null;
        });
    }

    FirstStaffAssignment.Binding assign(StaffRole role, String zone) {
        return service.assign(admin, id, new FirstStaffAssignment.Request(role, zone));
    }

    @ParameterizedTest @EnumSource(StaffRole.class)
    void assignsFirstRoleAndReturnsSameBindingOnRepeat(StaffRole role) {
        var assigned = assign(role, null);
        var profile = staff.findById(assigned.profileId()).orElseThrow();
        assertThat(assigned.accountProfileId()).isEqualTo(id);
        assertThat(profile.getStaffId()).isEqualTo("SD-" + id);
        assertThat(profile.getAssignedZone()).isNull();
        assertThat(profile.getDepartment()).isEqualTo(switch (role) {
            case COURIER -> "FIELD_LOGISTICS"; case DISPATCHER -> "DISPATCH_OPERATIONS"; case ADMIN -> "PLATFORM_ADMINISTRATION";
        });
        assertThat(assign(role, null)).isEqualTo(assigned);
        if (role == StaffRole.COURIER) {
            assertThat(listedCouriers("")).contains(sub);
            assertThat(listedCouriers("ZONE_1")).doesNotContain(sub);
        }
        assertThat(identity.getEffectiveRoles(sub)).containsExactly(role.name());
        assertThat(audits.findByTargetSub(sub)).singleElement().extracting(IdentityReconciliationAudit::getOutcome)
                .isEqualTo(ReconciliationOutcome.SUCCESS);
        verify(identity, times(1)).grantRole(sub, role.name());
    }

    @Test void retainsIndependentCustomerMappingAndSelectedZone() {
        direct.add("CUSTOMER");
        var result = assign(StaffRole.COURIER, "ZONE_1");
        assertThat(staff.findById(result.profileId()).orElseThrow().getAssignedZone()).isEqualTo("ZONE_1");
        assertThat(identity.getEffectiveRoles(sub)).containsExactlyInAnyOrder("CUSTOMER", "COURIER");
        assertThat(listedCouriers("ZONE_1")).contains(sub);
        assertThat(listedCouriers("ZONE_2")).doesNotContain(sub);
        assertThatThrownBy(() -> assign(StaffRole.COURIER, "ZONE_2")).isInstanceOf(StaffProvisioningException.class);
    }

    private List<String> listedCouriers(String zone) {
        when(identity.identityExists(sub)).thenReturn(true);
        var recorder = io.grpc.testing.StreamRecorder.<com.swiftdrop.accounts.v1.AvailableCouriersSummaryResponse>create();
        directory.getAvailableCouriersSummary(com.swiftdrop.accounts.v1.AvailableCouriersSummaryRequest.newBuilder()
                .setZoneFilter(zone).setPageSize(50).build(), recorder);
        return recorder.getValues().getFirst().getItemsList().stream()
                .map(com.swiftdrop.accounts.v1.CourierSummaryItem::getCourierSub).toList();
    }

    @Test void refusesHistoricalUnlinkedAndSuspendedStaff() {
        sql.update("insert into staff_profiles (id,keycloak_sub,staff_role,department,staff_id,status,created_at,updated_at) values (?,?, 'COURIER','Ops',?,'SUSPENDED',now(),now())",
                UUID.randomUUID(), sub, sub);
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(StaffProvisioningException.class);
        verify(identity, never()).grantRole(anyString(), anyString());
    }

    @Test void deniesIneligibleTargetsBeforeGrant() {
        when(identity.getEffectiveRoles(sub)).thenReturn(Set.of("CUSTOMER", "DISPATCHER"));
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(StaffProvisioningException.class);
        when(identity.getEffectiveRoles(sub)).thenReturn(Set.of("CUSTOMER"));
        when(merchants.findByKeycloakSub(sub)).thenReturn(Optional.of(mock(Merchant.class)));
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(StaffProvisioningException.class);
        when(merchants.findByKeycloakSub(sub)).thenReturn(Optional.empty());
        when(identity.getUserIdentity(sub)).thenReturn(Optional.of(new KeycloakUserIdentity(sub, "", "", false)));
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(StaffProvisioningException.class);
        when(identity.getUserIdentity(sub)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(IdentityNotFoundException.class);
        verify(identity, never()).grantRole(anyString(), anyString());
    }

    @Test void initialCommitFailureCannotLeaveAnIdentityGrant() {
        doAnswer(call -> {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void beforeCommit(boolean readOnly) { throw new IllegalStateException("simulated commit failure"); }
            });
            return Set.of();
        }).when(identity).getUserRoles(sub);
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(IllegalStateException.class);
        assertThat(staff.findByKeycloakSub(sub)).isEmpty();
        var intent = audits.findByTargetSub(sub).getFirst();
        assertThat(intent.getOutcome()).isEqualTo(ReconciliationOutcome.PENDING_RETRY);
        assertThat(recovery.retryReconciliation(intent.getId(), admin).outcome()).isEqualTo(ReconciliationOutcome.DENIED);
        assertThat(audits.findById(intent.getId()).orElseThrow().getStatusAfter()).isEqualTo("REVOKED_ORPHAN");
        verify(identity, never()).grantRole(anyString(), anyString());
    }

    @Test void missingProfileDuringRecoveryRevokesAnUnconfirmedGrant() {
        doAnswer(call -> {
            direct.add("ADMIN");
            throw new KeycloakAdminUnavailableException("simulated lost grant response");
        }).when(identity).grantRole(sub, "ADMIN");
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(KeycloakAdminUnavailableException.class);
        var pending = audits.findByTargetSub(sub).getFirst();
        sql.update("delete from staff_profiles where keycloak_sub = ?", sub);
        assertThat(recovery.retryReconciliation(pending.getId(), admin).outcome()).isEqualTo(ReconciliationOutcome.DENIED);
        assertThat(identity.getEffectiveRoles(sub)).containsExactly("CUSTOMER");
    }

    @Test void recoversAfterDefaultRemovalResponseIsLost() {
        doAnswer(call -> { bundle.set(false); throw new KeycloakAdminUnavailableException("simulated timeout"); })
                .when(identity).removeDefaultRoles(sub);
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(KeycloakAdminUnavailableException.class);
        var pending = audits.findByTargetSub(sub).getFirst();
        assertThat(pending.getOutcome()).isEqualTo(ReconciliationOutcome.PENDING_RETRY);
        assertThat(recovery.retryReconciliation(pending.getId(), admin).outcome()).isEqualTo(ReconciliationOutcome.SUCCESS);
        assertThat(assign(StaffRole.ADMIN, null).accountProfileId()).isEqualTo(id);
        verify(identity, times(1)).grantRole(sub, "ADMIN");
    }

    @Test void suspensionWaitsForInFlightFirstGrantBeforeRevoking() throws Exception {
        var grantConnection = new CompletableFuture<Integer>();
        var suspensionConnection = new CompletableFuture<Integer>();
        var allowGrant = new CountDownLatch(1);
        doAnswer(call -> {
            grantConnection.complete(sql.queryForObject("select pg_backend_pid()", Integer.class));
            assertThat(allowGrant.await(20, TimeUnit.SECONDS)).isTrue();
            direct.add("DISPATCHER");
            return null;
        }).when(identity).grantRole(sub, "DISPATCHER");
        when(identity.reconcileRole(sub, "DISPATCHER", false)).thenAnswer(call -> {
            direct.remove("DISPATCHER");
            return ReconciliationResult.success(sub, "DISPATCHER", "Revoked");
        });

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var assignment = executor.submit(() -> assign(StaffRole.DISPATCHER, null));
            try {
                int granting = grantConnection.get(10, TimeUnit.SECONDS);
                var suspension = executor.submit(() -> tx.execute(status -> {
                    suspensionConnection.complete(sql.queryForObject("select pg_backend_pid()", Integer.class));
                    return lifecycle.suspendStaff(admin, sub, "End staff access");
                }));
                int suspending = suspensionConnection.get(10, TimeUnit.SECONDS);
                // Wait for PostgreSQL to report actual contention, independent of thread scheduling.
                await().atMost(10, TimeUnit.SECONDS).until(() -> Boolean.TRUE.equals(sql.queryForObject(
                        "select ? = any(pg_blocking_pids(?))", Boolean.class, granting, suspending)));
                verify(identity, never()).reconcileRole(sub, "DISPATCHER", false);
                allowGrant.countDown();
                assignment.get(10, TimeUnit.SECONDS);
                assertThat(suspension.get(10, TimeUnit.SECONDS).outcome()).isEqualTo(ReconciliationOutcome.SUCCESS);
            } finally {
                allowGrant.countDown();
            }
        }
        assertThat(staff.findByKeycloakSub(sub).orElseThrow().getStatus()).isEqualTo(StaffStatus.SUSPENDED);
        assertThat(identity.getEffectiveRoles(sub)).doesNotContain("DISPATCHER");
    }

    @Test void identicalConcurrentRequestsReturnSameBinding() throws Exception {
        var start = new CountDownLatch(1);
        Callable<FirstStaffAssignment.Binding> action = () -> {
            start.await();
            return assign(StaffRole.DISPATCHER, null);
        };
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var left = executor.submit(action);
            var right = executor.submit(action);
            start.countDown();
            assertThat(left.get(20, TimeUnit.SECONDS)).isEqualTo(right.get(20, TimeUnit.SECONDS));
        }
        verify(identity, times(1)).grantRole(sub, "DISPATCHER");
    }

    @Test void repeatRepairsMissingIdentityRoleButCannotReactivateInactiveStaff() {
        var result = assign(StaffRole.DISPATCHER, null);
        direct.remove("DISPATCHER");
        assertThat(assign(StaffRole.DISPATCHER, null)).isEqualTo(result);
        assertThat(identity.getEffectiveRoles(sub)).containsExactly("DISPATCHER");
        sql.update("update staff_profiles set status = 'INACTIVE' where id = ?", result.profileId());
        assertThatThrownBy(() -> assign(StaffRole.DISPATCHER, null)).isInstanceOf(StaffProvisioningException.class);
        verify(identity, times(2)).grantRole(sub, "DISPATCHER");
    }

    @Test void duplicateGeneratedStaffIdCannotTakeAnotherEmployeesIdentity() {
        sql.update("insert into staff_profiles (id,keycloak_sub,staff_role,department,staff_id,status,created_at,updated_at) values (?,?, 'COURIER','Ops',?,'ACTIVE',now(),now())",
                UUID.randomUUID(), UUID.randomUUID().toString(), "SD-" + id);
        assertThatThrownBy(() -> assign(StaffRole.ADMIN, null)).isInstanceOf(StaffProvisioningException.class);
        verify(identity, never()).grantRole(anyString(), anyString());
    }

    @Test void competingAdminsCannotCreateTwoAssignments() throws Exception {
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Boolean>> results = new ArrayList<>();
            for (var role : List.of(StaffRole.ADMIN, StaffRole.DISPATCHER)) {
                results.add(executor.submit(() -> {
                    start.await();
                    try { assign(role, null); return true; }
                    catch (StaffProvisioningException expected) { return false; }
                }));
            }
            start.countDown();
            assertThat(List.of(results.get(0).get(20, TimeUnit.SECONDS), results.get(1).get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(true, false);
        }
        assertThat(identity.getEffectiveRoles(sub)).hasSize(1);
        assertThat(audits.findByTargetSub(sub)).hasSize(1);
    }
}
