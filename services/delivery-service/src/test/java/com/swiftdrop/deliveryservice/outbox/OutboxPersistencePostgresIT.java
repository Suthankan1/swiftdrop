package com.swiftdrop.deliveryservice.outbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftdrop.deliveryservice.assignment.CourierAssignmentContract;
import com.swiftdrop.deliveryservice.core.Parcel;
import com.swiftdrop.deliveryservice.core.ParcelRepository;
import com.swiftdrop.deliveryservice.core.ParcelStatus;
import com.swiftdrop.deliveryservice.status.StatusHistory;
import com.swiftdrop.deliveryservice.status.StatusHistoryRepository;
import com.swiftdrop.deliveryservice.status.StatusTransitionService;
import com.swiftdrop.deliveryservice.status.dto.ParcelStatusChangeResponse;
import com.swiftdrop.deliveryservice.status.dto.UpdateStatusRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class OutboxPersistencePostgresIT {

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine")
            .withDatabaseName("delivery_db")
            .withUsername("delivery_app")
            .withPassword("delivery_secret");

    @DynamicPropertySource
    static void configureDatasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("swiftdrop.outbox.relay.enabled", () -> "false"); // Disable automatic scheduled polling in test
    }

    @TestConfiguration
    static class TestAssignmentConfig {
        @Bean
        @Primary
        public CourierAssignmentContract testCourierAssignment() {
            return new CourierAssignmentContract() {
                @Override
                public boolean hasActiveAssignment(UUID parcelId, String courierSub) {
                    return true;
                }

                @Override
                public Optional<String> getActiveCourierSub(UUID parcelId) {
                    return Optional.of("courier-it-outbox");
                }

                @Override
                public int getActiveCourierWorkload(String courierSub) {
                    return 1;
                }
            };
        }
    }

    @Autowired
    private ParcelRepository parcelRepository;

    @Autowired
    private StatusHistoryRepository statusHistoryRepository;

    @Autowired
    private OutboxEventRepository outboxEventRepository;

    @Autowired
    private StatusTransitionService statusTransitionService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private KafkaOutboxRelay relay;

    @Autowired
    private OutboxRelayProperties relayProperties;

    private final ObjectMapper objectMapper = new ObjectMapper();
    private UUID parcelId;
    private final String courierSub = "courier-it-outbox";

    @BeforeEach
    void setUp() {
        parcelId = createParcel();
    }

    private UUID createParcel() {
        UUID id = UUID.randomUUID();
        Parcel parcel = new Parcel(
                id,
                "SWD-OUTBOX-" + UUID.randomUUID().toString().substring(0, 8),
                "sender-customer-1",
                UUID.randomUUID(),
                UUID.randomUUID(),
                "2026.1",
                120000L,
                "LKR",
                new BigDecimal("1.200")
        );
        parcelRepository.saveAndFlush(parcel);
        return id;
    }

    @Test
    @DisplayName("1. State transition atomically commits Parcel version, StatusHistory row, and OutboxEvent row")
    void testAtomicCommitThreeWay() throws Exception {
        UpdateStatusRequest request = new UpdateStatusRequest(
                ParcelStatus.PICKED_UP,
                1L,
                "Courier received parcel from merchant warehouse.",
                null,
                null
        );

        ParcelStatusChangeResponse response = statusTransitionService.updateStatus(
                parcelId,
                request,
                courierSub,
                List.of("ROLE_COURIER")
        );

        assertThat(response.currentStatus()).isEqualTo("PICKED_UP");
        assertThat(response.stateVersion()).isEqualTo(2L);

        // Verify Parcel
        Parcel updatedParcel = parcelRepository.findById(parcelId).orElseThrow();
        assertThat(updatedParcel.getStatus()).isEqualTo(ParcelStatus.PICKED_UP);
        assertThat(updatedParcel.getVersion()).isEqualTo(2L);

        // Verify History
        List<StatusHistory> histories = statusHistoryRepository.findByParcelIdOrderByResultingVersionAsc(parcelId);
        assertThat(histories).hasSize(1);
        assertThat(histories.get(0).getNewStatus()).isEqualTo(ParcelStatus.PICKED_UP);
        assertThat(histories.get(0).getResultingVersion()).isEqualTo(2L);

        // Verify Outbox Event
        List<OutboxEvent> outboxEvents = outboxEventRepository.findByAggregateIdOrderByAggregateVersionAsc(parcelId);
        assertThat(outboxEvents).hasSize(1);
        OutboxEvent event = outboxEvents.get(0);
        assertThat(event.getAggregateId()).isEqualTo(parcelId);
        assertThat(event.getAggregateType()).isEqualTo("PARCEL");
        assertThat(event.getAggregateVersion()).isEqualTo(2L);
        assertThat(event.getEventType()).isEqualTo("parcel.status.changed.v1");
        assertThat(event.getTopic()).isEqualTo("parcel.lifecycle.v1");
        assertThat(event.getPartitionKey()).isEqualTo(parcelId.toString());
        assertThat(event.getStatus()).isEqualTo(OutboxStatus.PENDING);
        assertThat(event.getAttemptCount()).isEqualTo(0);

        JsonNode root = objectMapper.readTree(event.getPayload());
        assertThat(root.get("aggregateVersion").asLong()).isEqualTo(2L);
        assertThat(root.get("payload").get("newStatus").asText()).isEqualTo("PICKED_UP");
    }

    @Test
    @DisplayName("2. Database constraint failure in outbox_events rolls back Parcel and StatusHistory completely")
    void testForcedRollbackAllThree() {
        // Pre-insert an outbox event with version 2 to induce unique constraint violation (uq_outbox_aggregate_version)
        OutboxEvent conflictingEvent = new OutboxEvent(
                UUID.randomUUID(),
                "PARCEL",
                parcelId,
                2L,
                "parcel.status.changed.v1",
                "1.0.0",
                "{\"conflict\":true}",
                "parcel.lifecycle.v1",
                parcelId.toString()
        );
        outboxEventRepository.saveAndFlush(conflictingEvent);

        UpdateStatusRequest request = new UpdateStatusRequest(
                ParcelStatus.PICKED_UP,
                1L,
                "Should fail due to duplicate outbox aggregate version",
                null,
                null
        );

        // Executing updateStatus should trigger DataIntegrityViolationException on outbox save
        assertThatThrownBy(() -> statusTransitionService.updateStatus(
                parcelId,
                request,
                courierSub,
                List.of("ROLE_COURIER")
        )).isInstanceOf(DataIntegrityViolationException.class);

        // Verify rollback: Parcel remains CREATED at version 1
        Parcel parcel = parcelRepository.findById(parcelId).orElseThrow();
        assertThat(parcel.getStatus()).isEqualTo(ParcelStatus.CREATED);
        assertThat(parcel.getVersion()).isEqualTo(1L);

        // Verify rollback: StatusHistory remains empty (0 rows)
        List<StatusHistory> histories = statusHistoryRepository.findByParcelIdOrderByResultingVersionAsc(parcelId);
        assertThat(histories).isEmpty();

        // Verify outbox has only the pre-existing conflict event
        List<OutboxEvent> outboxEvents = outboxEventRepository.findByAggregateIdOrderByAggregateVersionAsc(parcelId);
        assertThat(outboxEvents).hasSize(1);
        assertThat(outboxEvents.get(0).getEventId()).isEqualTo(conflictingEvent.getEventId());
    }

    @Test
    @DisplayName("3. Multi-worker concurrent claiming with FOR UPDATE SKIP LOCKED guarantees disjoint claim sets")
    void testMultiWorkerConcurrentClaiming() throws Exception {
        // Create 10 parcels and 10 matching pending events to satisfy foreign key constraint
        List<Parcel> parcels = new ArrayList<>();
        List<OutboxEvent> events = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            UUID pId = UUID.randomUUID();
            parcels.add(new Parcel(
                    pId,
                    "SWD-CONC-" + i + "-" + UUID.randomUUID().toString().substring(0, 8),
                    "sender-1",
                    UUID.randomUUID(),
                    UUID.randomUUID(),
                    "2026.1",
                    100000L,
                    "LKR",
                    new BigDecimal("1.000")
            ));
            events.add(new OutboxEvent(
                    UUID.randomUUID(),
                    "PARCEL",
                    pId,
                    1L,
                    "parcel.status.changed.v1",
                    "1.0.0",
                    "{}",
                    "parcel.lifecycle.v1",
                    pId.toString()
            ));
        }
        parcelRepository.saveAllAndFlush(parcels);
        outboxEventRepository.saveAllAndFlush(events);

        int workerCount = 2;
        int batchSize = 5;
        ExecutorService executor = Executors.newFixedThreadPool(workerCount);
        CountDownLatch startLatch = new CountDownLatch(1);
        CountDownLatch batchesRead = new CountDownLatch(workerCount);
        List<Future<List<UUID>>> futures = new ArrayList<>();

        for (int w = 0; w < workerCount; w++) {
            futures.add(executor.submit(() -> {
                startLatch.await();
                TransactionTemplate txTemplate = new TransactionTemplate(transactionManager);
                return txTemplate.execute(status -> {
                    List<UUID> ids = outboxEventRepository.claimNextBatch(
                            Instant.now(),
                            5,
                            batchSize
                    ).stream().map(OutboxEvent::getEventId).toList();

                    // Keep both transactions open until both SELECTs have acquired their row locks.
                    batchesRead.countDown();
                    try {
                        assertThat(batchesRead.await(5, TimeUnit.SECONDS))
                                .as("both workers finish claiming before either transaction commits")
                                .isTrue();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new AssertionError("Interrupted while waiting for both batches", e);
                    }
                    return ids;
                });
            }));
        }

        // Release latch to trigger concurrent execution
        startLatch.countDown();
        executor.shutdown();
        assertThat(executor.awaitTermination(10, TimeUnit.SECONDS)).isTrue();

        List<UUID> worker1Claims = futures.get(0).get();
        List<UUID> worker2Claims = futures.get(1).get();

        assertThat(worker1Claims).hasSize(5);
        assertThat(worker2Claims).hasSize(5);

        // Verify mutual exclusion (disjoint sets)
        Set<UUID> intersection = new HashSet<>(worker1Claims);
        intersection.retainAll(worker2Claims);
        assertThat(intersection).isEmpty();
    }

    @Test
    @DisplayName("4. Expired in-flight claim is safely reclaimed by subsequent polling")
    void testExpiredClaimReclaimed() {
        TransactionTemplate txTemplate = new TransactionTemplate(transactionManager);
        UUID expiredEventId = UUID.randomUUID();

        txTemplate.executeWithoutResult(status -> {
            OutboxEvent expiredEvent = new OutboxEvent(
                    expiredEventId,
                    "PARCEL",
                    parcelId,
                    10L,
                    "parcel.status.changed.v1",
                    "1.0.0",
                    "{}",
                    "parcel.lifecycle.v1",
                    parcelId.toString()
            );
            expiredEvent.setStatus(OutboxStatus.IN_FLIGHT);
            expiredEvent.setClaimedBy("crashed-worker-old");
            // Claim expired 10 seconds ago
            expiredEvent.setClaimExpiresAt(Instant.now().minus(Duration.ofSeconds(10)));
            outboxEventRepository.saveAndFlush(expiredEvent);
        });

        // Claiming next batch should pick up the expired IN_FLIGHT event
        List<OutboxEvent> reclaimed = txTemplate.execute(status ->
                outboxEventRepository.claimNextBatch(
                        Instant.now(),
                        5,
                        10
                )
        );

        assertThat(reclaimed).isNotNull();
        boolean found = reclaimed.stream().anyMatch(e -> e.getEventId().equals(expiredEventId));
        assertThat(found).isTrue();
    }

    @ParameterizedTest(name = "A {0} predecessor and a due {1} successor")
    @CsvSource({
            "FAILED, PENDING, false",
            "FAILED, IN_FLIGHT, false",
            "FAILED, FAILED, false",
            "IN_FLIGHT, PENDING, false",
            "DEAD_LETTER, PENDING, false",
            "PUBLISHED, PENDING, true"
    })
    void claimsOnlyThePublishableVersionOfEachParcel(
            OutboxStatus predecessorStatus, OutboxStatus successorStatus, boolean expectSuccessor
    ) {
        Instant now = Instant.parse("2000-01-01T00:00:00Z");
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        OutboxEvent predecessor = candidate(parcelId, 1L, predecessorStatus, now.plusSeconds(30));
        OutboxEvent successor = candidate(parcelId, 2L, successorStatus, now.minusSeconds(1));
        OutboxEvent future = candidate(parcelId, 3L, OutboxStatus.FAILED, now.plusSeconds(30));
        OutboxEvent unrelated = candidate(createParcel(), 1L, OutboxStatus.PENDING, now.minusSeconds(1));
        List<OutboxEvent> rows = List.of(predecessor, successor, future, unrelated);

        outboxEventRepository.saveAllAndFlush(rows);
        try {
            if (expectSuccessor) {
                assertThat(claimedIds(tx, now)).containsExactlyInAnyOrder(successor.getEventId(), unrelated.getEventId());
            } else {
                assertThat(claimedIds(tx, now)).containsExactly(unrelated.getEventId());
            }

            if (predecessorStatus == OutboxStatus.DEAD_LETTER) {
                int requeued = tx.execute(status -> outboxEventRepository.requeueDeadLetters(now));
                assertThat(requeued).isEqualTo(1);
                assertThat(claimedIds(tx, now)).containsExactlyInAnyOrder(
                        predecessor.getEventId(), unrelated.getEventId());
            }

            predecessor.setStatus(OutboxStatus.PUBLISHED);
            outboxEventRepository.saveAndFlush(predecessor);
            assertThat(claimedIds(tx, now)).containsExactlyInAnyOrder(successor.getEventId(), unrelated.getEventId());

            successor.setStatus(OutboxStatus.PUBLISHED);
            outboxEventRepository.saveAndFlush(successor);
            assertThat(claimedIds(tx, now)).containsExactly(unrelated.getEventId());
            assertThat(claimedIds(tx, now.plusSeconds(30))).containsExactlyInAnyOrder(
                    future.getEventId(), unrelated.getEventId());
        } finally {
            outboxEventRepository.deleteAllByIdInBatch(rows.stream().map(OutboxEvent::getEventId).toList());
        }
    }

    @Test
    void replacedClaimCannotSendOrChangeTheNewWorkersOutcome() {
        Instant now = Instant.parse("2000-01-01T00:00:00Z");
        OutboxEvent event = candidate(parcelId, 1L, OutboxStatus.PENDING, now.minusSeconds(1));
        outboxEventRepository.saveAndFlush(event);
        UUID eventId = event.getEventId();
        try {
            OutboxEvent firstClaim = relay.claimEvents(now).getFirst();
            String oldToken = firstClaim.getClaimedBy();
            Instant reclaimedAt = firstClaim.getClaimExpiresAt().plusSeconds(1);
            KafkaOutboxRelay otherWorker = new KafkaOutboxRelay(outboxEventRepository, relayProperties, null);
            TransactionTemplate tx = new TransactionTemplate(transactionManager);

            int firstAttempt = tx.execute(status -> outboxEventRepository.prepareClaimForSend(
                    eventId, oldToken, now, firstClaim.getClaimExpiresAt()));
            assertThat(firstAttempt).isEqualTo(1);
            int expiredAttempt = tx.execute(status -> outboxEventRepository.prepareClaimForSend(
                    eventId, oldToken, reclaimedAt, reclaimedAt.plusSeconds(30)));
            assertThat(expiredAttempt).isZero();

            OutboxEvent secondClaim = tx.execute(status -> otherWorker.claimEvents(reclaimedAt)).getFirst();
            String newToken = secondClaim.getClaimedBy();
            assertThat(newToken).isNotEqualTo(oldToken);
            assertThat(secondClaim.getAttemptCount()).isEqualTo(1);
            int secondAttempt = tx.execute(status -> outboxEventRepository.prepareClaimForSend(
                    eventId, newToken, reclaimedAt, reclaimedAt.plusSeconds(30)));
            assertThat(secondAttempt).isEqualTo(1);

            assertThat(relay.markPublished(eventId, oldToken, reclaimedAt)).isFalse();
            assertThat(relay.markFailed(eventId, oldToken, "late failure")).isFalse();
            assertThat(outboxEventRepository.findById(eventId).orElseThrow().getClaimedBy())
                    .isEqualTo(newToken);
            assertThat(relay.markPublished(eventId, newToken, reclaimedAt)).isTrue();
            assertThat(relay.markFailed(eventId, oldToken, "late failure after publication")).isFalse();

            OutboxEvent published = outboxEventRepository.findById(eventId).orElseThrow();
            assertThat(published.getStatus()).isEqualTo(OutboxStatus.PUBLISHED);
            assertThat(published.getAttemptCount()).isEqualTo(2);
            assertThat(published.getClaimedBy()).isNull();
            assertThat(published.getLastError()).isNull();
        } finally {
            outboxEventRepository.deleteById(eventId);
        }
    }

    private OutboxEvent candidate(UUID aggregateId, long version, OutboxStatus status, Instant dueAt) {
        OutboxEvent event = new OutboxEvent(
                UUID.randomUUID(), "PARCEL", aggregateId, version, "parcel.status.changed.v1",
                "1.0.0", "{}", "parcel.lifecycle.v1", aggregateId.toString()
        );
        event.setStatus(status);
        event.setNextAttemptAt(dueAt);
        if (status == OutboxStatus.IN_FLIGHT) {
            event.setClaimedBy("ordering-test-worker");
            event.setClaimExpiresAt(dueAt);
        }
        return event;
    }

    private List<UUID> claimedIds(TransactionTemplate tx, Instant now) {
        return tx.execute(status -> outboxEventRepository.claimNextBatch(now, 5, 10)
                .stream().map(OutboxEvent::getEventId).toList());
    }

}
