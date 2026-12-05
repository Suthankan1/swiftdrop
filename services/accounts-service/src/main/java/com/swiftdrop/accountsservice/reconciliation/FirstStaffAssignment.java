package com.swiftdrop.accountsservice.reconciliation;

import com.swiftdrop.accountsservice.identity.TrustedIdentity;
import com.swiftdrop.accountsservice.identity.keycloak.IdentityNotFoundException;
import com.swiftdrop.accountsservice.identity.keycloak.KeycloakAdminUnavailableException;
import com.swiftdrop.accountsservice.identity.keycloak.KeycloakIdentityAdapter;
import com.swiftdrop.accountsservice.identity.keycloak.ReconciliationOutcome;
import com.swiftdrop.accountsservice.identity.keycloak.ReconciliationResult;
import com.swiftdrop.accountsservice.merchant.MerchantRepository;
import com.swiftdrop.accountsservice.profile.AccountProfile;
import com.swiftdrop.accountsservice.profile.AccountProfileRepository;
import com.swiftdrop.accountsservice.staff.StaffProfile;
import com.swiftdrop.accountsservice.staff.StaffProfileRepository;
import com.swiftdrop.accountsservice.staff.StaffProvisioningException;
import com.swiftdrop.accountsservice.staff.StaffRole;
import com.swiftdrop.accountsservice.staff.StaffStatus;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class FirstStaffAssignment {
    private static final String PREFIX = "first-staff:";
    public record Request(StaffRole role, String assignedZone) {
        public Request {
            if (assignedZone != null && assignedZone.isBlank()) assignedZone = null;
            if (role == null || assignedZone != null && (role != StaffRole.COURIER
                    || !assignedZone.matches("[A-Z][A-Z0-9_]{0,31}"))) {
                throw new IllegalArgumentException("Select a staff role and a valid optional courier zone");
            }
        }
    }
    public record Binding(UUID accountProfileId, UUID profileId, StaffRole role) {}
    private record Attempt(Binding binding, UUID auditId) {}

    private final AccountProfileRepository accounts;
    private final StaffProfileRepository staff;
    private final MerchantRepository merchants;
    private final KeycloakIdentityAdapter identity;
    private final IdentityReconciliationAuditRepository audits;
    private final ReconciliationAuditService auditWriter;
    private final EntityManager entities;
    private final TransactionTemplate transaction;

    public FirstStaffAssignment(AccountProfileRepository accounts, StaffProfileRepository staff,
            MerchantRepository merchants, KeycloakIdentityAdapter identity, IdentityReconciliationAuditRepository audits,
            ReconciliationAuditService auditWriter, EntityManager entities, TransactionTemplate transaction) {
        this.accounts = accounts;
        this.staff = staff;
        this.merchants = merchants;
        this.identity = identity;
        this.audits = audits;
        this.auditWriter = auditWriter;
        this.entities = entities;
        this.transaction = transaction;
    }

    public Binding assign(TrustedIdentity actor, UUID accountId, Request request) {
        requireAdmin(actor);
        Attempt attempt = transaction.execute(status -> prepare(actor, accountId, request));
        if (attempt.auditId() != null) {
            ReconciliationResult result = transaction.execute(status -> finish(accountId, attempt.auditId()));
            if (result.outcome() != ReconciliationOutcome.SUCCESS) throw pending();
        }
        return attempt.binding();
    }

    private Attempt prepare(TrustedIdentity actor, UUID accountId, Request request) {
        AccountProfile account = lockAccount(accountId);
        String sub = account.getKeycloakSub();
        checkTarget(sub);
        var roles = identity.getEffectiveRoles(sub);
        var previous = staff.findByKeycloakSub(sub);
        String staffId = "SD-" + accountId;
        var lastAttempt = audits.findFirstByTargetSubAndCorrelationIdOrderByCreatedAtDesc(sub, PREFIX + accountId);
        var unresolved = lastAttempt.filter(a -> a.getOutcome() == ReconciliationOutcome.PENDING_RETRY);
        if (previous.isPresent()) {
            var profile = previous.get();
            if (!accountId.equals(profile.getAccountProfileId()) || !staffId.equals(profile.getStaffId())
                    || profile.getRole() != request.role() || profile.getStatus() != StaffStatus.ACTIVE
                    || !Objects.equals(profile.getAssignedZone(), request.assignedZone())) throw conflict();
            if (unresolved.isPresent()) {
                // A simultaneous identical submission can finish the same committed operation.
                return new Attempt(new Binding(accountId, profile.getId(), profile.getRole()), unresolved.get().getId());
            }
            var confirmed = lastAttempt.filter(a -> a.getOutcome() == ReconciliationOutcome.SUCCESS
                    && a.getTargetRole().equals(request.role().name())).orElseThrow(FirstStaffAssignment::conflict);
            if (!onlyTargetRoles(roles, request.role().name())) throw conflict();
            Binding binding = new Binding(accountId, profile.getId(), profile.getRole());
            boolean directCustomerMissing = "DIRECT_CUSTOMER".equals(confirmed.getStatusBefore()) && !roles.contains("CUSTOMER");
            if (roles.contains(request.role().name()) && !identity.hasDefaultRoles(sub) && !directCustomerMissing) {
                return new Attempt(binding, null);
            }
            return new Attempt(binding, recordIntent(actor, binding, sub, confirmed.getStatusBefore()));
        }
        if (unresolved.isPresent()) throw pending();
        if (!Set.of("CUSTOMER").equals(roles) || staff.existsByStaffId(staffId)) throw conflict();
        String before = identity.getUserRoles(sub).contains("CUSTOMER") ? "DIRECT_CUSTOMER" : "CUSTOMER";
        String department = switch (request.role()) {
            case COURIER -> "FIELD_LOGISTICS";
            case DISPATCHER -> "DISPATCH_OPERATIONS";
            case ADMIN -> "PLATFORM_ADMINISTRATION";
        };
        var now = Instant.now();
        var profile = new StaffProfile(UUID.randomUUID(), accountId, sub, staffId, request.role(),
                department, request.assignedZone(), StaffStatus.ACTIVE, now, now);
        staff.save(profile);
        try {
            entities.flush(); // A manual provision can race the registered-user command.
        } catch (org.hibernate.exception.ConstraintViolationException databaseError) {
            String constraint = databaseError.getConstraintName();
            if ("uq_staff_profiles_staff_id".equals(constraint) || "uq_staff_profiles_keycloak_sub".equals(constraint)) {
                throw conflict();
            }
            throw databaseError;
        }
        Binding binding = new Binding(accountId, profile.getId(), request.role());
        return new Attempt(binding, recordIntent(actor, binding, sub, before));
    }

    private UUID recordIntent(TrustedIdentity actor, Binding binding, String sub, String before) {
        // REQUIRES_NEW preserves the audit even if the enclosing staff transaction fails to commit.
        return auditWriter.recordAudit(sub, binding.role().name(), "PROVISION_STAFF", before, "PENDING",
                ReconciliationOutcome.PENDING_RETRY, actor.subject(), PREFIX + binding.accountProfileId(), null);
    }

    static boolean isAssignment(IdentityReconciliationAudit audit) {
        return "PROVISION_STAFF".equals(audit.getAction()) && audit.getCorrelationId() != null
                && audit.getCorrelationId().startsWith(PREFIX);
    }

    // Called in the recovery transaction or after prepare has committed. The account lock
    // also makes a retry wait for a grant whose HTTP response has not arrived yet.
    ReconciliationResult recover(IdentityReconciliationAudit audit, TrustedIdentity actor) {
        requireAdmin(actor);
        UUID accountId = UUID.fromString(audit.getCorrelationId().substring(PREFIX.length()));
        return finish(accountId, audit.getId());
    }

    private ReconciliationResult finish(UUID accountId, UUID auditId) {
        var account = lockAccount(accountId);
        var audit = entities.find(IdentityReconciliationAudit.class, auditId);
        entities.refresh(audit);
        String sub = account.getKeycloakSub();
        String role = audit.getTargetRole();
        if (!sub.equals(audit.getTargetSub())) throw conflict();
        if (audit.getOutcome() != ReconciliationOutcome.PENDING_RETRY) {
            return new ReconciliationResult(sub, role, audit.getOutcome(), "Assignment already reviewed", Instant.now());
        }
        var profile = staff.findByKeycloakSub(sub).orElse(null);
        if (profile != null) entities.refresh(profile, LockModeType.PESSIMISTIC_WRITE);
        if (profile == null || profile.getStatus() != StaffStatus.ACTIVE) {
            // Default roles are only removed after a committed active profile exists.
            if (profile != null && (!profile.getRole().name().equals(role)
                    || !accountId.equals(profile.getAccountProfileId()))) throw conflict();
            if (identity.getUserIdentity(sub).isEmpty()) {
                audit.updateOutcome(ReconciliationOutcome.DENIED, audit.getAttemptCount() + 1, "DELETED",
                        "Identity no longer exists", Instant.now());
                return ReconciliationResult.denied(sub, role, "Identity no longer exists");
            }
            identity.revokeRole(sub, role);
            var roles = identity.getEffectiveRoles(sub);
            if (roles.contains(role)) throw pending();
            if (profile == null && !roles.contains("CUSTOMER")) throw pending();
            audit.updateOutcome(ReconciliationOutcome.DENIED, audit.getAttemptCount() + 1, profile == null ? "REVOKED_ORPHAN" : profile.getStatus().name(),
                    "No active staff assignment", Instant.now());
            return ReconciliationResult.denied(sub, role, "No active staff assignment");
        }
        if (!accountId.equals(profile.getAccountProfileId()) || !profile.getRole().name().equals(role)) throw conflict();
        checkTarget(sub);
        var roles = identity.getEffectiveRoles(sub);
        if (!onlyTargetRoles(roles, role)) throw conflict();
        if (!roles.contains(role)) identity.grantRole(sub, role);
        if (identity.hasDefaultRoles(sub)) identity.removeDefaultRoles(sub);
        var verified = identity.getEffectiveRoles(sub);
        if (!verified.contains(role) || !onlyTargetRoles(verified, role) || identity.hasDefaultRoles(sub)
                || "DIRECT_CUSTOMER".equals(audit.getStatusBefore()) && !verified.contains("CUSTOMER")) throw pending();
        audit.updateOutcome(ReconciliationOutcome.SUCCESS, audit.getAttemptCount(), "ACTIVE", null, Instant.now());
        return ReconciliationResult.success(sub, role, "Staff assignment confirmed");
    }

    private AccountProfile lockAccount(UUID id) {
        return accounts.lockById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }

    private void checkTarget(String sub) {
        var user = identity.getUserIdentity(sub).orElseThrow(() -> new IdentityNotFoundException(sub));
        if (!sub.equals(user.subject()) || !user.enabled() || accounts.isSignInDisabled(sub)
                || merchants.findByKeycloakSub(sub).isPresent()) throw conflict();
    }

    private static boolean onlyTargetRoles(Set<String> roles, String target) {
        return roles.stream().allMatch(r -> r.equals(target) || r.equals("CUSTOMER"));
    }

    private static void requireAdmin(TrustedIdentity actor) {
        if (actor == null || actor.subject() == null || actor.subject().isBlank() || !actor.roles().contains("ADMIN"))
            throw new AccessDeniedException("Administrator required");
    }

    private static StaffProvisioningException conflict() {
        return new StaffProvisioningException("Account is ineligible or already has a conflicting staff assignment");
    }

    private static KeycloakAdminUnavailableException pending() {
        return new KeycloakAdminUnavailableException("Staff assignment unconfirmed. Refresh the assignment audit.");
    }
}
