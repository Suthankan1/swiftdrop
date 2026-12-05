package com.swiftdrop.accountsservice.reconciliation;

import com.swiftdrop.accountsservice.identity.CurrentIdentityProvider;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/admin/users")
public class FirstStaffAssignmentController {
    private final CurrentIdentityProvider identity;
    private final FirstStaffAssignment assignments;

    public FirstStaffAssignmentController(CurrentIdentityProvider identity, FirstStaffAssignment assignments) {
        this.identity = identity;
        this.assignments = assignments;
    }

    @PostMapping("/{accountProfileId}/staff")
    public ResponseEntity<FirstStaffAssignment.Binding> assign(@PathVariable UUID accountProfileId,
            @RequestBody FirstStaffAssignment.Request request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(assignments.assign(identity.currentIdentity(), accountProfileId, request));
    }
}
