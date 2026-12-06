package com.swiftdrop.deliveryservice.assignment.controller;

import com.swiftdrop.deliveryservice.assignment.DeliveryAssignmentService;
import com.swiftdrop.deliveryservice.assignment.dto.AssignCourierRequest;
import com.swiftdrop.deliveryservice.assignment.dto.AssignmentAuditResponse;
import com.swiftdrop.deliveryservice.assignment.dto.AssignmentResponse;
import com.swiftdrop.deliveryservice.assignment.dto.CloseAssignmentRequest;
import com.swiftdrop.deliveryservice.assignment.dto.CourierWorkloadItem;
import com.swiftdrop.deliveryservice.assignment.dto.ReassignCourierRequest;
import com.swiftdrop.deliveryservice.assignment.exception.AssignmentConflictException;
import com.swiftdrop.deliveryservice.query.dto.PagedResponse;
import jakarta.validation.Valid;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import com.swiftdrop.deliveryservice.core.ParcelStatus;

/**
 * REST Controller for courier assignment, reassignment, closure, and audit lifecycle commands.
 *
 * Implements REST contracts in openapi-delivery.yaml.
 */
@RestController
@RequestMapping("/api/v1/assignments")
public class AssignmentController {

    private final DeliveryAssignmentService assignmentService;

    public AssignmentController(DeliveryAssignmentService assignmentService) {
        this.assignmentService = assignmentService;
    }

    @PostMapping
    public ResponseEntity<AssignmentResponse> assignCourier(
            @Valid @RequestBody AssignCourierRequest request,
            Authentication authentication) {

        String dispatcherSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        AssignmentResponse response = assignmentService.assignCourier(
                request,
                dispatcherSub,
                roles
        );

        return ResponseEntity.ok(response);
    }

    @PostMapping("/reassign")
    public ResponseEntity<AssignmentResponse> reassignCourier(
            @Valid @RequestBody ReassignCourierRequest request,
            Authentication authentication) {

        String dispatcherSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        AssignmentResponse response = assignmentService.reassignCourier(
                request,
                dispatcherSub,
                roles
        );

        return ResponseEntity.ok(response);
    }

    @PostMapping("/{assignmentId}/reassign")
    public ResponseEntity<AssignmentResponse> reassignCourierWithId(
            @PathVariable("assignmentId") UUID assignmentId,
            @Valid @RequestBody ReassignCourierRequest request,
            Authentication authentication) {

        String dispatcherSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        if (request.currentAssignmentId() != null && !request.currentAssignmentId().equals(assignmentId)) {
            throw new AssignmentConflictException(
                    "Path assignment ID " + assignmentId + " does not match body currentAssignmentId " + request.currentAssignmentId()
            );
        }

        ReassignCourierRequest effectiveRequest = new ReassignCourierRequest(
                request.parcelId(),
                request.replacementCourierSub(),
                request.expectedVersion(),
                assignmentId,
                request.reason()
        );

        AssignmentResponse response = assignmentService.reassignCourier(
                effectiveRequest,
                dispatcherSub,
                roles
        );

        return ResponseEntity.ok(response);
    }

    @PostMapping("/close")
    public ResponseEntity<AssignmentResponse> closeAssignment(
            @Valid @RequestBody CloseAssignmentRequest request,
            Authentication authentication) {

        String dispatcherSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        AssignmentResponse response = assignmentService.closeAssignment(
                request,
                dispatcherSub,
                roles
        );

        return ResponseEntity.ok(response);
    }

    @PostMapping("/{assignmentId}/close")
    public ResponseEntity<AssignmentResponse> closeAssignmentWithId(
            @PathVariable("assignmentId") UUID assignmentId,
            @Valid @RequestBody CloseAssignmentRequest request,
            Authentication authentication) {

        String dispatcherSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        if (request.assignmentId() != null && !request.assignmentId().equals(assignmentId)) {
            throw new AssignmentConflictException(
                    "Path assignment ID " + assignmentId + " does not match body assignmentId " + request.assignmentId()
            );
        }

        CloseAssignmentRequest effectiveRequest = new CloseAssignmentRequest(
                request.parcelId(),
                request.expectedVersion(),
                assignmentId,
                request.reason()
        );

        AssignmentResponse response = assignmentService.closeAssignment(
                effectiveRequest,
                dispatcherSub,
                roles
        );

        return ResponseEntity.ok(response);
    }

    @GetMapping("/parcels/{parcelId}/history")
    public ResponseEntity<List<AssignmentAuditResponse>> getAssignmentHistory(
            @PathVariable("parcelId") UUID parcelId,
            Authentication authentication) {

        String actorSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        List<AssignmentAuditResponse> history = assignmentService.getAssignmentAuditHistory(
                parcelId,
                actorSub,
                roles
        );

        return ResponseEntity.ok(history);
    }

    @GetMapping("/{parcelId}/history")
    public ResponseEntity<List<AssignmentAuditResponse>> getAssignmentHistoryAlias(
            @PathVariable("parcelId") UUID parcelId,
            Authentication authentication) {
        return getAssignmentHistory(parcelId, authentication);
    }

    @GetMapping("/my")
    public ResponseEntity<PagedResponse<AssignmentResponse>> getMyAssignments(
            @RequestParam(name = "activeOnly", defaultValue = "true") boolean activeOnly,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size,
            @RequestParam(name = "assignedSince", required = false) String assignedSince,
            @RequestParam(name = "trackingNumber", required = false) String trackingNumber,
            @RequestParam(name = "status", required = false) String status,
            Authentication authentication) {

        String courierSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);

        java.time.Instant since = null;
        if (assignedSince != null && !assignedSince.isBlank()) {
            try {
                since = java.time.Instant.parse(assignedSince.trim());
            } catch (java.time.format.DateTimeParseException ex) {
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "assignedSince must be an ISO-8601 instant, e.g. 2026-11-09T00:00:00Z");
            }
            java.time.Instant now = java.time.Instant.now();
            if (since.isAfter(now.plus(java.time.Duration.ofDays(1))) || since.isBefore(now.minus(java.time.Duration.ofDays(366)))) {
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "assignedSince must be within the last year");
            }
        }

        ParcelStatus parcelStatus = parseStatus(status);
        PagedResponse<AssignmentResponse> response;
        if (trackingNumber != null || parcelStatus != null) {
            response = assignmentService.getMyAssignments(
                    courierSub, roles, activeOnly, since, trackingNumber, parcelStatus, PageRequest.of(page, size));
        } else {
            response = assignmentService.getMyAssignments(
                    courierSub, roles, activeOnly, since, PageRequest.of(page, size));
        }

        return ResponseEntity.ok(response);
    }

    @GetMapping("/my/history")
    public ResponseEntity<PagedResponse<AssignmentResponse>> getMyHistory(
            @RequestParam(name = "status", required = false) String status,
            @RequestParam(name = "completedSince", required = false) String completedSince,
            @RequestParam(name = "completedUntil", required = false) String completedUntil,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size,
            Authentication authentication) {
        String courierSub = extractSubject(authentication);
        Collection<String> roles = extractRoles(authentication);
        ParcelStatus parcelStatus = parseTerminalStatus(status);
        java.time.Instant since = parseInstant(completedSince, "completedSince");
        java.time.Instant until = parseInstant(completedUntil, "completedUntil");
        return ResponseEntity.ok(assignmentService.getMyHistory(
                courierSub,
                roles,
                parcelStatus,
                since,
                until,
                PageRequest.of(page, size)
        ));
    }

    private ParcelStatus parseTerminalStatus(String value) {
        ParcelStatus parsed = parseStatus(value);
        if (parsed != null && !parsed.isTerminal()) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST,
                    "History status must be DELIVERED or FAILED.");
        }
        return parsed;
    }

    private ParcelStatus parseStatus(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return ParcelStatus.valueOf(value.trim().toUpperCase(java.util.Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST, "Unsupported parcel status.");
        }
    }

    private java.time.Instant parseInstant(String value, String parameter) {
        if (value == null || value.isBlank()) return null;
        try {
            return java.time.Instant.parse(value.trim());
        } catch (java.time.format.DateTimeParseException ex) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST, parameter + " must be an ISO-8601 instant.");
        }
    }

    @GetMapping("/workload")
    public ResponseEntity<PagedResponse<CourierWorkloadItem>> listCourierWorkload(
            @RequestParam String courierSub,
            @RequestParam(defaultValue = "true") boolean activeOnly,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            Authentication authentication) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(assignmentService.listCourierWorkload(courierSub, activeOnly, page, size, extractRoles(authentication)));
    }

    @GetMapping
    public ResponseEntity<PagedResponse<AssignmentResponse>> listAssignments(
            @RequestParam(name = "activeOnly", defaultValue = "true") boolean activeOnly,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size,
            Authentication authentication) {
        Collection<String> roles = extractRoles(authentication);
        if (roles.contains("ROLE_DISPATCHER") || roles.contains("ROLE_ADMIN")
                || roles.contains("DISPATCHER") || roles.contains("ADMIN")) {
            return ResponseEntity.ok(assignmentService.listAssignments(activeOnly,
                    PageRequest.of(Math.max(0, page), Math.max(1, Math.min(size, 100)))));
        }
        return getMyAssignments(activeOnly, page, size, null, null, null, authentication);
    }

    private String extractSubject(Authentication authentication) {
        if (authentication instanceof JwtAuthenticationToken jwtToken) {
            return jwtToken.getToken().getSubject();
        }
        if (authentication != null && authentication.getPrincipal() instanceof Jwt jwt) {
            return jwt.getSubject();
        }
        if (authentication != null && authentication.getName() != null) {
            return authentication.getName();
        }
        return "anonymous";
    }

    private Collection<String> extractRoles(Authentication authentication) {
        if (authentication == null) {
            return Collections.emptyList();
        }
        return authentication.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .toList();
    }
}
