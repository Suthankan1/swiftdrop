package com.swiftdrop.deliveryservice.query;

import com.swiftdrop.deliveryservice.assignment.DeliveryAssignment;
import com.swiftdrop.deliveryservice.assignment.DeliveryAssignmentRepository;
import com.swiftdrop.deliveryservice.core.Parcel;
import com.swiftdrop.deliveryservice.core.ParcelRepository;
import com.swiftdrop.deliveryservice.core.ParcelStatus;
import com.swiftdrop.deliveryservice.query.dto.MerchantOrderSummary;
import com.swiftdrop.deliveryservice.query.dto.ParcelDetailResponse;
import com.swiftdrop.deliveryservice.query.dto.ParcelStatusGroup;
import com.swiftdrop.deliveryservice.query.service.DefaultParcelQueryService;
import com.swiftdrop.deliveryservice.query.service.MerchantOrderQueryService;
import com.swiftdrop.deliveryservice.status.StatusHistory;
import com.swiftdrop.deliveryservice.status.StatusHistoryRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ParcelReadPersistencePostgresIT {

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
    private ParcelRepository parcelRepository;

    @Autowired
    private StatusHistoryRepository historyRepository;

    @Autowired
    private DeliveryAssignmentRepository assignmentRepository;

    @Autowired
    private DefaultParcelQueryService parcelQueryService;

    @BeforeEach
    void cleanUp() {
        assignmentRepository.deleteAll();
        historyRepository.deleteAll();
        parcelRepository.deleteAll();
    }

    @Test
    void statusGroupsFilterAuthorizedRowsBeforeCountingAndPaging() {
        String customer = "fixture-customer";
        UUID merchantId = UUID.randomUUID();
        Instant cutoff = Instant.parse("2026-10-25T13:10:00Z");
        UUID firstCompleted = UUID.fromString("00000000-0000-4000-8000-000000000001");
        UUID secondCompleted = UUID.fromString("00000000-0000-4000-8000-000000000002");
        Parcel ownDelivered = makeParcel(firstCompleted, "DEL101", customer, null, ParcelStatus.DELIVERED, cutoff);
        Parcel ownFailed = makeParcel(secondCompleted, "DEL102", customer, null, ParcelStatus.FAILED, cutoff);
        Parcel ownActive = makeParcel(UUID.randomUUID(), "ACT100", customer, null, ParcelStatus.CREATED, cutoff.plusSeconds(10));
        Parcel ownBusiness = makeParcel(UUID.randomUUID(), "BUS101", "merchant-colleague", merchantId, ParcelStatus.DELIVERED, cutoff.plusSeconds(20));
        Parcel unrelated = makeParcel(UUID.randomUUID(), "OTH101", "other-sender", UUID.randomUUID(), ParcelStatus.DELIVERED, cutoff.plusSeconds(30));
        parcelRepository.saveAllAndFlush(List.of(unrelated, ownBusiness, ownDelivered, ownFailed, ownActive));

        Jwt customerToken = Jwt.withTokenValue("fixture").header("alg", "RS256").subject(customer)
                .claim("roles", List.of("CUSTOMER")).build();
        PageRequest first = PageRequest.of(0, 1);
        PageRequest second = PageRequest.of(1, 1);
        var unfiltered = parcelQueryService.listParcelsForCaller(customerToken, first);
        assertThat(unfiltered.totalElements()).isEqualTo(3);
        assertThat(unfiltered.items()).extracting(ParcelDetailResponse::parcelId).containsExactly(ownActive.getParcelId());

        var completed = parcelQueryService.listParcelsForCaller(customerToken, first, ParcelStatusGroup.COMPLETED);
        assertThat(completed.totalElements()).isEqualTo(2);
        assertThat(completed.totalPages()).isEqualTo(2);
        assertThat(completed.hasNext()).isTrue();
        assertThat(completed.items()).extracting(ParcelDetailResponse::parcelId).containsExactly(secondCompleted);
        var last = parcelQueryService.listParcelsForCaller(customerToken, second, ParcelStatusGroup.COMPLETED);
        assertThat(last.items()).extracting(ParcelDetailResponse::parcelId).containsExactly(firstCompleted);
        assertThat(last.hasNext()).isFalse();

        var active = parcelQueryService.listParcelsForCaller(customerToken, first, ParcelStatusGroup.ACTIVE);
        assertThat(active.totalElements()).isEqualTo(1);
        assertThat(active.items()).extracting(ParcelDetailResponse::parcelId).containsExactly(ownActive.getParcelId());
        assertThat(parcelQueryService.listParcelsForCaller(customerToken, second, ParcelStatusGroup.ACTIVE).items())
                .isEmpty();

        Jwt merchantToken = Jwt.withTokenValue("mixed-fixture").header("alg", "RS256").subject(customer)
                .claim("roles", List.of("CUSTOMER", "MERCHANT")).claim("merchant_id", merchantId.toString()).build();
        var mixed = parcelQueryService.listParcelsForCaller(merchantToken, PageRequest.of(0, 3), ParcelStatusGroup.COMPLETED);
        assertThat(mixed.totalElements()).isEqualTo(3);
        assertThat(mixed.items()).extracting(ParcelDetailResponse::parcelId)
                .containsExactly(ownBusiness.getParcelId(), secondCompleted, firstCompleted);
        Jwt stranger = Jwt.withTokenValue("stranger").header("alg", "RS256").subject("no-parcels")
                .claim("roles", List.of("CUSTOMER")).build();
        var empty = parcelQueryService.listParcelsForCaller(stranger, first, ParcelStatusGroup.COMPLETED);
        assertThat(empty.items()).isEmpty();
        assertThat(empty.totalElements()).isZero();
    }

    private Parcel makeParcel(UUID id, String reference, String sender, UUID merchant, ParcelStatus status, Instant createdAt) {
        Parcel parcel = new Parcel(id, "SWD-20261025-" + reference, sender, UUID.randomUUID(), UUID.randomUUID(),
                "RATE-V1", 250000L, "LKR", new BigDecimal("1.500"));
        parcel.setMerchantId(merchant);
        parcel.setStatus(status);
        parcel.setCreatedAt(createdAt);
        return parcel;
    }

    @Test
    @DisplayName("Verify status history queries enforce deterministic resultingVersion order and pagination")
    void testStatusHistoryPaginationAndOrder() {
        UUID parcelId = UUID.randomUUID();
        Parcel parcel = new Parcel(
                parcelId,
                "SWD-20261025-PST001",
                "customer-sub-1",
                UUID.randomUUID(),
                UUID.randomUUID(),
                "RATE-V1",
                250000L,
                "LKR",
                new BigDecimal("1.500")
        );
        parcelRepository.saveAndFlush(parcel);

        Instant now = Instant.now();
        // Insert history in non-chronological order to test DB sorting
        StatusHistory h2 = new StatusHistory(
                UUID.randomUUID(), parcelId, ParcelStatus.CREATED, ParcelStatus.PICKED_UP,
                null, "Picked up", null, "courier-sub-1", 2L, now.plusSeconds(10)
        );
        StatusHistory h1 = new StatusHistory(
                UUID.randomUUID(), parcelId, null, ParcelStatus.CREATED,
                null, "Booked", null, "customer-sub-1", 1L, now
        );
        StatusHistory h3 = new StatusHistory(
                UUID.randomUUID(), parcelId, ParcelStatus.PICKED_UP, ParcelStatus.IN_TRANSIT,
                null, "In transit", null, "courier-sub-1", 3L, now.plusSeconds(20)
        );

        historyRepository.save(h2);
        historyRepository.save(h1);
        historyRepository.save(h3);
        historyRepository.flush();

        Page<StatusHistory> page = historyRepository.findByParcelIdOrderByResultingVersionAsc(
                parcelId,
                PageRequest.of(0, 2)
        );

        assertThat(page.getTotalElements()).isEqualTo(3);
        assertThat(page.getTotalPages()).isEqualTo(2);
        assertThat(page.getContent()).hasSize(2);
        assertThat(page.getContent().get(0).getResultingVersion()).isEqualTo(1L);
        assertThat(page.getContent().get(1).getResultingVersion()).isEqualTo(2L);

        // Page 2
        Page<StatusHistory> page2 = historyRepository.findByParcelIdOrderByResultingVersionAsc(
                parcelId,
                PageRequest.of(1, 2)
        );
        assertThat(page2.getContent()).hasSize(1);
        assertThat(page2.getContent().get(0).getResultingVersion()).isEqualTo(3L);
    }

    @Test
    @DisplayName("Verify own-assignment queries filter by courier and active flag with pagination")
    void testCourierAssignmentQueries() {
        UUID p1 = UUID.randomUUID();
        UUID p2 = UUID.randomUUID();
        UUID p3 = UUID.randomUUID();

        parcelRepository.save(new Parcel(p1, "SWD-20261025-PST002", "c1", null, null, "V1", 100L, "LKR", null));
        parcelRepository.save(new Parcel(p2, "SWD-20261025-PST003", "c1", null, null, "V1", 100L, "LKR", null));
        parcelRepository.save(new Parcel(p3, "SWD-20261025-PST004", "c1", null, null, "V1", 100L, "LKR", null));
        parcelRepository.flush();

        String courier1 = "courier-alice";
        String courier2 = "courier-bob";
        Instant now = Instant.now();

        // Active assignment for courier1 on p1
        assignmentRepository.save(new DeliveryAssignment(UUID.randomUUID(), p1, courier1, "disp", now, null, true));
        // Ended assignment for courier1 on p2
        assignmentRepository.save(new DeliveryAssignment(UUID.randomUUID(), p2, courier1, "disp", now.minusSeconds(3600), now.minusSeconds(1800), false));
        // Active assignment for courier2 on p3
        assignmentRepository.save(new DeliveryAssignment(UUID.randomUUID(), p3, courier2, "disp", now, null, true));
        assignmentRepository.flush();

        // Courier1 active-only query
        Page<DeliveryAssignment> activePage = assignmentRepository.findByCourierSubAndActiveTrueOrderByAssignedAtDesc(
                courier1,
                PageRequest.of(0, 10)
        );
        assertThat(activePage.getTotalElements()).isEqualTo(1);
        assertThat(activePage.getContent().get(0).getParcelId()).isEqualTo(p1);

        // Courier1 all assignments query (active + historical)
        Page<DeliveryAssignment> allPage = assignmentRepository.findByCourierSubOrderByAssignedAtDesc(
                courier1,
                PageRequest.of(0, 10)
        );
        assertThat(allPage.getTotalElements()).isEqualTo(2);

        // Courier2 active query
        Page<DeliveryAssignment> courier2Page = assignmentRepository.findByCourierSubAndActiveTrueOrderByAssignedAtDesc(
                courier2,
                PageRequest.of(0, 10)
        );
        assertThat(courier2Page.getTotalElements()).isEqualTo(1);
        assertThat(courier2Page.getContent().get(0).getParcelId()).isEqualTo(p3);
    }

    @Test
    void merchantSearchCountsOnlyTheVerifiedBusinessBeforePaging() {
        UUID merchant = UUID.randomUUID();
        UUID anotherMerchant = UUID.randomUUID();
        Instant earlier = Instant.parse("2026-10-25T00:00:00Z");
        UUID orderId = UUID.fromString("ab215abe-9000-4000-8000-000100000001");
        UUID newerId = UUID.fromString("ab215abe-9000-4000-8000-000100000002");
        Parcel matching = buildMerchantOrder(orderId, "MATCH1", merchant, ParcelStatus.DELIVERED, earlier);
        Parcel newer = buildMerchantOrder(newerId, "OTHER1", merchant, ParcelStatus.IN_TRANSIT, earlier.plusSeconds(60));
        Parcel personal = buildMerchantOrder(UUID.randomUUID(), "MATCH2", null, ParcelStatus.DELIVERED, earlier.plusSeconds(120));
        Parcel otherTenant = buildMerchantOrder(UUID.randomUUID(), "MATCH3", anotherMerchant, ParcelStatus.DELIVERED, earlier.plusSeconds(180));
        parcelRepository.saveAllAndFlush(List.of(matching, newer, personal, otherTenant));

        MerchantOrderQueryService orders = new MerchantOrderQueryService(
                subject -> "merchant-fixture".equals(subject) ? Optional.of(merchant) : Optional.empty(), parcelRepository);
        Jwt token = Jwt.withTokenValue("merchant-fixture").header("alg", "RS256").subject("merchant-fixture")
                .claim("roles", List.of("CUSTOMER", "MERCHANT")).claim("merchant_id", anotherMerchant.toString()).build();

        var unfiltered = orders.listOrders(token, 0, 1, "", "ALL");
        assertThat(unfiltered.items()).extracting(MerchantOrderSummary::parcelId).containsExactly(newerId);
        assertThat(unfiltered.totalElements()).isEqualTo(2);
        assertThat(unfiltered.hasNext()).isTrue();
        var filtered = orders.listOrders(token, 0, 1, "mATch", "DELIVERED");
        assertThat(filtered.items()).extracting(MerchantOrderSummary::parcelId).containsExactly(orderId);
        assertThat(filtered.totalElements()).isEqualTo(1);
        assertThat(filtered.hasNext()).isFalse();

        assertThat(orders.listOrders(token, 0, 10, "AB215ABE", "ALL").totalElements()).isEqualTo(2);
        assertThat(orders.listOrders(token, 0, 10, "%", "ALL").totalElements()).isZero();
        assertThat(orders.listOrders(token, 0, 1, "", "ACTIVE").items())
                .extracting(MerchantOrderSummary::parcelId).containsExactly(newerId);
        assertThat(orders.listOrders(token, 1, 1, "", "ALL").items())
                .extracting(MerchantOrderSummary::parcelId).containsExactly(orderId);

        Jwt ineligible = Jwt.withTokenValue("ineligible").header("alg", "RS256").subject("other-merchant")
                .claim("roles", List.of("MERCHANT")).claim("merchant_id", merchant.toString()).build();
        assertThatThrownBy(() -> orders.listOrders(ineligible, 0, 10, "", "ALL"))
                .isInstanceOfSatisfying(ResponseStatusException.class, error -> assertThat(error.getStatusCode().value()).isEqualTo(403));
    }

    private Parcel buildMerchantOrder(UUID id, String reference, UUID merchant, ParcelStatus status, Instant createdAt) {
        Parcel parcel = new Parcel(id, "SWD-20261025-" + reference, "merchant-fixture",
                UUID.randomUUID(), UUID.randomUUID(), "RATE-V1", 250000L, "LKR", new BigDecimal("1.500"));
        parcel.setMerchantId(merchant);
        parcel.setStatus(status);
        parcel.setCreatedAt(createdAt);
        return parcel;
    }
}
