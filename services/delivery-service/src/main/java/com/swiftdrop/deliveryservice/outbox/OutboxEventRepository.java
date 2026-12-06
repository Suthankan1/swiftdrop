package com.swiftdrop.deliveryservice.outbox;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Spring Data JPA Repository for managing OutboxEvent records.
 */
@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {

    Optional<OutboxEvent> findByAggregateIdAndAggregateVersion(UUID aggregateId, Long aggregateVersion);

    List<OutboxEvent> findByAggregateIdOrderByAggregateVersionAsc(UUID aggregateId);

    long countByStatus(OutboxStatus status);

    @Query("SELECT MIN(e.createdAt) FROM OutboxEvent e WHERE e.status = :status")
    Optional<Instant> findOldestCreatedAtByStatus(@Param("status") OutboxStatus status);

    /**
     * Atomically locks and returns candidate events for relaying.
     * Uses PostgreSQL native FOR UPDATE SKIP LOCKED to prevent concurrency contention
     * and double-processing across multiple workers.
     *
     * Only a parcel's first unpublished event may be claimed. Later versions wait
     * through retries and dead-letter recovery while other parcels remain eligible.
     */
    @Query(value = """
            SELECT * FROM outbox_events
            WHERE (
                (status = 'PENDING' AND next_attempt_at <= :now)
                OR (status = 'IN_FLIGHT' AND claim_expires_at <= :now)
                OR (status = 'FAILED' AND next_attempt_at <= :now AND attempt_count < :maxAttempts)
            )
              AND NOT EXISTS (
                  SELECT 1 FROM outbox_events earlier
                  WHERE earlier.aggregate_id = outbox_events.aggregate_id
                    AND earlier.aggregate_version < outbox_events.aggregate_version
                    AND earlier.status <> 'PUBLISHED')
            ORDER BY aggregate_id, aggregate_version ASC
            LIMIT :batchSize
            FOR UPDATE SKIP LOCKED
            """, nativeQuery = true)
    List<OutboxEvent> claimNextBatch(
            @Param("now") Instant now,
            @Param("maxAttempts") int maxAttempts,
            @Param("batchSize") int batchSize
    );

    @Modifying
    @Query(value = """
            UPDATE outbox_events
            SET claim_expires_at = :expiresAt, last_attempt_at = :now, attempt_count = attempt_count + 1
            WHERE event_id = :eventId
              AND status = 'IN_FLIGHT'
              AND claimed_by = :claimToken
              AND claim_expires_at > :now
            """, nativeQuery = true)
    int prepareClaimForSend(
            @Param("eventId") UUID eventId,
            @Param("claimToken") String claimToken,
            @Param("now") Instant now,
            @Param("expiresAt") Instant expiresAt
    );

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            SELECT e FROM OutboxEvent e
            WHERE e.eventId = :eventId AND e.status = :status AND e.claimedBy = :claimToken
            """)
    Optional<OutboxEvent> lockClaimedEvent(
            @Param("eventId") UUID eventId,
            @Param("status") OutboxStatus status,
            @Param("claimToken") String claimToken
    );

    /** Moves dead-lettered events back to retry; returns how many were requeued. */
    @Modifying
    @Query(value = """
            UPDATE outbox_events
            SET status = 'FAILED', attempt_count = 0, next_attempt_at = :now
            WHERE status = 'DEAD_LETTER'
            """, nativeQuery = true)
    int requeueDeadLetters(@Param("now") Instant now);
}
