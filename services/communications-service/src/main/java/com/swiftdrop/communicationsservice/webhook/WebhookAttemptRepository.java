package com.swiftdrop.communicationsservice.webhook;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface WebhookAttemptRepository extends JpaRepository<WebhookAttempt, UUID> {

    List<WebhookAttempt> findByDeliveryIdOrderByAttemptedAtDesc(UUID deliveryId);

    java.util.Optional<WebhookAttempt> findTopByDeliveryIdOrderByAttemptedAtDesc(UUID deliveryId);

    @Query(value = """
            SELECT DISTINCT ON (attempt.delivery_id) attempt.*
            FROM webhook_attempts attempt
            WHERE attempt.delivery_id IN (:deliveryIds)
            ORDER BY attempt.delivery_id, attempt.attempted_at DESC, attempt.attempt_id DESC
            """, nativeQuery = true)
    List<WebhookAttempt> findLatestByDeliveryIds(@Param("deliveryIds") List<UUID> deliveryIds);

    long countByDeliveryId(UUID deliveryId);
}
