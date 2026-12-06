package com.swiftdrop.deliveryservice;

import com.swiftdrop.deliveryservice.core.Parcel;
import com.swiftdrop.deliveryservice.core.ParcelRepository;
import com.swiftdrop.deliveryservice.core.ParcelStatus;
import com.swiftdrop.deliveryservice.idempotency.IdempotencyRecord;
import com.swiftdrop.deliveryservice.idempotency.IdempotencyRecordRepository;
import com.swiftdrop.deliveryservice.idempotency.IdempotencyStatus;
import com.swiftdrop.deliveryservice.status.StatusHistory;
import com.swiftdrop.deliveryservice.status.StatusHistoryRepository;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DeliveryPersistencePostgresIT {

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
    }

    @Autowired
    private Flyway flyway;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ParcelRepository parcelRepository;

    @Autowired
    private StatusHistoryRepository statusHistoryRepository;

    @Autowired
    private IdempotencyRecordRepository idempotencyRecordRepository;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Test
    void upgradesV12AfterLockContentionWithoutLosingOutboxUniqueness() throws Exception {
        String schema = "outbox_index_upgrade";
        var migrations = Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .defaultSchema(schema)
                .schemas(schema);
        migrations.target("12").load().migrate();
        assertThat(outboxVersionIndexes(schema))
                .containsExactly("idx_outbox_aggregate_version", "uq_outbox_aggregate_version");

        UUID parcel = UUID.randomUUID();
        jdbc.update("INSERT INTO outbox_index_upgrade.parcels (parcel_id, tracking_number, sender_sub) VALUES (?, ?, ?)",
                parcel, "SWD-INDEX-UPGRADE", "fixture-sender");
        String insertEvent = """
                INSERT INTO outbox_index_upgrade.outbox_events
                    (event_id, aggregate_id, aggregate_version, event_type, payload, partition_key)
                VALUES (?, ?, 1, 'parcel.status.changed.v1', '{}'::jsonb, ?)
                """;
        jdbc.update(insertEvent, UUID.randomUUID(), parcel, parcel.toString());

        Flyway upgrade = migrations.target("13").load();
        try (var reader = jdbc.getDataSource().getConnection()) {
            reader.setAutoCommit(false);
            try (var lock = reader.createStatement()) {
                lock.execute("LOCK TABLE outbox_index_upgrade.outbox_events IN ACCESS SHARE MODE");
                assertThatThrownBy(upgrade::migrate)
                        .isInstanceOf(FlywayException.class)
                        .hasMessageContaining("55P03");
            } finally {
                reader.rollback();
            }
        }

        assertThat(outboxVersionIndexes(schema))
                .containsExactly("idx_outbox_aggregate_version", "uq_outbox_aggregate_version");
        assertThat(upgrade.info().current().getVersion().getVersion()).isEqualTo("12");
        upgrade.migrate();

        assertThat(outboxVersionIndexes(schema)).containsExactly("uq_outbox_aggregate_version");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM outbox_index_upgrade.outbox_events", Long.class))
                .isEqualTo(1L);
        assertThatThrownBy(() -> jdbc.update(insertEvent, UUID.randomUUID(), parcel, parcel.toString()))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("uq_outbox_aggregate_version");
    }

    private List<String> outboxVersionIndexes(String schema) {
        return jdbc.queryForList("""
                SELECT indexname FROM pg_indexes
                WHERE schemaname = ? AND tablename = 'outbox_events'
                    AND indexname IN ('idx_outbox_aggregate_version', 'uq_outbox_aggregate_version')
                ORDER BY indexname
                """, String.class, schema);
    }


    @Test
    @DisplayName("Verify clean Flyway migrations through V13 on real PostgreSQL")
    void testFlywayMigrationExecution() {
        var info = flyway.info();
        assertThat(info.applied()).hasSize(13);
        assertThat(info.applied()[0].getDescription()).isEqualTo("create delivery schema");
        assertThat(info.applied()[0].getVersion().getVersion()).isEqualTo("1");
        assertThat(info.applied()[1].getDescription()).isEqualTo("create delivery assignments schema");
        assertThat(info.applied()[1].getVersion().getVersion()).isEqualTo("2");
        assertThat(info.applied()[2].getDescription()).isEqualTo("create outbox events schema");
        assertThat(info.applied()[2].getVersion().getVersion()).isEqualTo("3");
        assertThat(info.applied()[3].getDescription()).isEqualTo("create proof of delivery schema");
        assertThat(info.applied()[3].getVersion().getVersion()).isEqualTo("4");
        assertThat(info.applied()[4].getDescription()).isEqualTo("add proof retention tombstone");
        assertThat(info.applied()[4].getVersion().getVersion()).isEqualTo("5");
        assertThat(info.applied()[5].getDescription()).isEqualTo("add booking fields and quote uniqueness");
        assertThat(info.applied()[5].getVersion().getVersion()).isEqualTo("6");
        assertThat(info.applied()[6].getDescription()).isEqualTo("create assignment audit schema");
        assertThat(info.applied()[6].getVersion().getVersion()).isEqualTo("7");
        assertThat(info.applied()[7].getDescription()).isEqualTo("add parcels merchant created idx");
        assertThat(info.applied()[7].getVersion().getVersion()).isEqualTo("8");
        assertThat(info.applied()[10].getDescription()).isEqualTo("add active assignments partial idx");
        assertThat(info.applied()[10].getVersion().getVersion()).isEqualTo("11");
        assertThat(info.applied()[11].getDescription()).isEqualTo("widen parcel rate version");
        assertThat(info.applied()[11].getVersion().getVersion()).isEqualTo("12");
        assertThat(info.applied()[12].getDescription()).isEqualTo("drop redundant outbox version index");
        assertThat(info.applied()[12].getVersion().getVersion()).isEqualTo("13");
        assertThat(outboxVersionIndexes("public")).containsExactly("uq_outbox_aggregate_version");


        // Verify tables exist in public schema
        List<String> tables = jdbc.queryForList(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;",
                String.class
        );
        assertThat(tables).contains("flyway_schema_history", "idempotency_records", "parcels", "status_history", "delivery_assignments", "outbox_events", "proof_of_deliveries", "proof_cleanup_tasks", "delivery_assignment_audits");
    }

    @Test
    @DisplayName("Persist Parcel and StatusHistory atomically within single transaction")
    void testPersistParcelAndStatusHistory() {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);

        UUID parcelId = UUID.randomUUID();
        UUID historyId = UUID.randomUUID();
        String trackingNumber = "SWD-2026-IT-" + UUID.randomUUID().toString().substring(0, 8);

        tx.executeWithoutResult(status -> {
            Parcel parcel = new Parcel(
                    parcelId,
                    trackingNumber,
                    "customer-sub-100",
                    UUID.randomUUID(),
                    UUID.randomUUID(),
                    "2026.1",
                    125000L,
                    "LKR",
                    new BigDecimal("1.500")
            );
            parcelRepository.save(parcel);

            StatusHistory history = new StatusHistory(
                    historyId,
                    parcelId,
                    null,
                    ParcelStatus.CREATED,
                    null,
                    "Initial parcel booking",
                    null,
                    "customer-sub-100",
                    1L,
                    Instant.now()
            );
            statusHistoryRepository.save(history);
        });

        // Verify persisted records
        Parcel loadedParcel = parcelRepository.findById(parcelId).orElseThrow();
        assertThat(loadedParcel.getTrackingNumber()).isEqualTo(trackingNumber);
        assertThat(loadedParcel.getStatus()).isEqualTo(ParcelStatus.CREATED);
        assertThat(loadedParcel.getVersion()).isEqualTo(1L);

        List<StatusHistory> historyList = statusHistoryRepository.findByParcelIdOrderByResultingVersionAsc(parcelId);
        assertThat(historyList).hasSize(1);
        assertThat(historyList.get(0).getNewStatus()).isEqualTo(ParcelStatus.CREATED);
        assertThat(historyList.get(0).getResultingVersion()).isEqualTo(1L);
    }

    @Test
    @DisplayName("Enforce unique tracking number constraint on parcels table")
    void testUniqueTrackingNumberConstraint() {
        String trackingNumber = "SWD-DUPLICATE-TRACKING";

        Parcel parcel1 = new Parcel(
                UUID.randomUUID(),
                trackingNumber,
                "user-1",
                null, null, "v1", 1000L, "LKR", null
        );
        parcelRepository.saveAndFlush(parcel1);

        Parcel parcel2 = new Parcel(
                UUID.randomUUID(),
                trackingNumber,
                "user-2",
                null, null, "v1", 2000L, "LKR", null
        );

        assertThatThrownBy(() -> parcelRepository.saveAndFlush(parcel2))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("Enforce idempotency uniqueness constraint per (principal_or_tenant, idempotency_key)")
    void testIdempotencyUniquenessConstraint() {
        String principal = "merchant-tenant-101";
        String key = "idem-req-999";
        Instant expires = Instant.now().plusSeconds(3600);

        IdempotencyRecord record1 = new IdempotencyRecord(
                UUID.randomUUID(),
                principal,
                key,
                "digest-1",
                IdempotencyStatus.IN_PROGRESS,
                null,
                expires
        );
        idempotencyRecordRepository.saveAndFlush(record1);
        assertThat(idempotencyRecordRepository.existsByPrincipalOrTenantAndIdempotencyKey(principal, key)).isTrue();
        assertThat(idempotencyRecordRepository.findByPrincipalOrTenantAndIdempotencyKey(principal, key))
                .isPresent()
                .hasValueSatisfying(r -> assertThat(r.getRecordId()).isEqualTo(record1.getRecordId()));

        IdempotencyRecord record2 = new IdempotencyRecord(
                UUID.randomUUID(),
                principal,
                key,
                "digest-2",
                IdempotencyStatus.IN_PROGRESS,
                null,
                expires
        );

        assertThatThrownBy(() -> idempotencyRecordRepository.saveAndFlush(record2))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("Enforce status check constraint on parcels table")
    void testParcelStatusCheckConstraint() {
        assertThatThrownBy(() -> {
            jdbc.execute(
                    "INSERT INTO parcels (parcel_id, tracking_number, sender_sub, status, version, currency) " +
                    "VALUES ('" + UUID.randomUUID() + "', 'SWD-INVALID-STATUS', 'sub', 'INVALID_STATUS', 1, 'LKR');"
            );
        }).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("Unassigned queue zone filter runs in the database on the quote snapshot's zone codes")
    void unassignedQueueFiltersByZoneCodeInTheDatabase() {
        String tag = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        String zoneA = "ZA_" + tag, zoneB = "ZB_" + tag, zoneC = "ZC_" + tag;
        UUID inA = saveWithRoute("SWD-ZONE-A-" + tag, zoneA, zoneB);
        UUID inC = saveWithRoute("SWD-ZONE-C-" + tag, zoneC, zoneC);
        UUID noSnapshot = saveWithRoute("SWD-ZONE-N-" + tag, null, null);

        var pageB = parcelRepository.findUnassignedParcelsInZone(zoneB, org.springframework.data.domain.PageRequest.of(0, 10));
        assertThat(pageB.getContent()).extracting(Parcel::getParcelId).containsExactly(inA);
        assertThat(pageB.getTotalElements()).isEqualTo(1);
        var pageC = parcelRepository.findUnassignedParcelsInZone(zoneC, org.springframework.data.domain.PageRequest.of(0, 10));
        assertThat(pageC.getContent()).extracting(Parcel::getParcelId).containsExactly(inC);
        assertThat(parcelRepository.findUnassignedParcelsInZone("NOPE_" + tag, org.springframework.data.domain.PageRequest.of(0, 10)))
                .isEmpty();
        // Parcels without a snapshot are never placed in a zone they may not belong to.
        assertThat(pageB.getContent()).extracting(Parcel::getParcelId).doesNotContain(noSnapshot);

        // An actively assigned parcel leaves the queue.
        jdbc.update("INSERT INTO delivery_assignments (assignment_id, parcel_id, courier_sub, assigned_by, active) VALUES (?, ?, 'c', 'd', true)",
                UUID.randomUUID(), inA);
        assertThat(parcelRepository.findUnassignedParcelsInZone(zoneB, org.springframework.data.domain.PageRequest.of(0, 10))).isEmpty();

        var route = com.swiftdrop.deliveryservice.core.ParcelRoute.of(parcelRepository.findById(inC).orElseThrow());
        assertThat(route.pickupZone()).isEqualTo(zoneC);
        assertThat(route.pickupZoneName()).isEqualTo("Name " + zoneC);
    }

    private UUID saveWithRoute(String trackingNumber, String pickupZone, String dropoffZone) {
        Parcel parcel = new Parcel(UUID.randomUUID(), trackingNumber, "sender-" + trackingNumber, null, UUID.randomUUID(),
                "RATE-1", 1000L, "LKR", new BigDecimal("1.00"));
        if (pickupZone != null) {
            parcel.setQuoteSnapshot("{\"pickupZone\":\"" + pickupZone + "\",\"dropoffZone\":\"" + dropoffZone
                    + "\",\"pickupZoneName\":\"Name " + pickupZone + "\",\"dropoffZoneName\":\"Name " + dropoffZone + "\"}");
        }
        parcelRepository.saveAndFlush(parcel);
        return parcel.getParcelId();
    }
}
