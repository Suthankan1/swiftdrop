package com.swiftdrop.accountsservice.staff;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface StaffProfileRepository extends Repository<StaffProfile, UUID>, JpaSpecificationExecutor<StaffProfile> {

    Page<StaffProfile> findAll(Pageable pageable);

    Optional<StaffProfile> findById(UUID id);

    Optional<StaffProfile> findByKeycloakSub(String keycloakSub);

    /** Hold the staff row through the status decision, identity mutation and transaction commit. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from StaffProfile s where s.keycloakSub = :subject")
    Optional<StaffProfile> lockByKeycloakSub(@Param("subject") String subject);

    Optional<StaffProfile> findByStaffId(String staffId);

    List<StaffProfile> findByKeycloakSubIn(List<String> subjects);

    boolean existsByKeycloakSub(String keycloakSub);

    boolean existsByStaffId(String staffId);

    List<StaffProfile> findByRole(StaffRole role);

    List<StaffProfile> findByRoleAndAssignedZone(StaffRole role, String assignedZone);

    StaffProfile save(StaffProfile staffProfile);
}
