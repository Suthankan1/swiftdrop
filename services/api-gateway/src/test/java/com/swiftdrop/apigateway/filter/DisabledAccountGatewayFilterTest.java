package com.swiftdrop.apigateway.filter;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static com.swiftdrop.apigateway.filter.DisabledAccountGatewayFilter.AccessDecision.ACTIVE;
import static com.swiftdrop.apigateway.filter.DisabledAccountGatewayFilter.AccessDecision.DISABLED;
import static com.swiftdrop.apigateway.filter.DisabledAccountGatewayFilter.AccessDecision.UNAVAILABLE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DisabledAccountGatewayFilterTest {
    private final AtomicLong now = new AtomicLong(10_000);
    private MockWebServer accounts;
    private SimpleMeterRegistry metrics;
    private DisabledAccountGatewayFilter filter;

    @BeforeEach
    void setUp() throws IOException {
        accounts = new MockWebServer();
        accounts.start();
        Clock clock = mock(Clock.class);
        when(clock.millis()).thenAnswer(invocation -> now.get());
        metrics = new SimpleMeterRegistry();
        filter = new DisabledAccountGatewayFilter(
                true, 20, WebClient.builder().baseUrl(accounts.url("/").toString()).build(), clock, metrics);
    }

    @AfterEach
    void tearDown() throws IOException {
        accounts.shutdown();
        metrics.close();
    }

    @Test
    void expiredAllowHoldsRequestsUntilAccountsRecovers() {
        accounts.enqueue(status(false));
        assertThat(decide("customer")).isEqualTo(ACTIVE);

        now.addAndGet(20_000);
        accounts.enqueue(new MockResponse().setResponseCode(503));
        assertThat(decide("customer")).isEqualTo(UNAVAILABLE);
        assertThat(decide("customer")).isEqualTo(UNAVAILABLE);
        assertThat(accounts.getRequestCount()).isEqualTo(2);

        now.addAndGet(5_000);
        accounts.enqueue(status(false));
        assertThat(decide("customer")).isEqualTo(ACTIVE);
        assertThat(accounts.getRequestCount()).isEqualTo(3);
    }

    @Test
    void expiredAllowCannotReuseACompletedLookupWhileItsResultIsBeingDelivered() {
        accounts.enqueue(status(false));
        accounts.enqueue(new MockResponse().setResponseCode(503));

        var decision = filter.decideAccess("reentrant-customer", "fixture-token")
                .flatMap(first -> {
                    assertThat(first).isEqualTo(ACTIVE);
                    now.addAndGet(20_000);
                    return filter.decideAccess("reentrant-customer", "fixture-token");
                })
                .block(Duration.ofSeconds(4));

        assertThat(decision).isEqualTo(UNAVAILABLE);
        assertThat(accounts.getRequestCount()).isEqualTo(2);
    }

    @Test
    void expiredDenialSurvivesTimeoutAndReenableRequiresAnActualAllow() {
        accounts.enqueue(status(true));
        assertThat(decide("disabled")).isEqualTo(DISABLED);

        now.addAndGet(20_000);
        accounts.enqueue(status(false).setBodyDelay(3, TimeUnit.SECONDS));
        assertThat(decide("disabled")).isEqualTo(DISABLED);
        assertThat(decide("disabled")).isEqualTo(DISABLED);
        assertThat(accounts.getRequestCount()).isEqualTo(2);

        now.addAndGet(5_000);
        accounts.enqueue(status(false));
        assertThat(decide("disabled")).isEqualTo(ACTIVE);
    }

    @Test
    void concurrentChecksForTheSameSubjectShareOneAccessRead() {
        accounts.enqueue(status(false).setBodyDelay(100, TimeUnit.MILLISECONDS));
        var first = filter.decideAccess("parallel-customer", "fixture-token");
        var second = filter.decideAccess("parallel-customer", "fixture-token");

        assertThat(Mono.zip(first, second).block(Duration.ofSeconds(4)).toList()).containsExactly(ACTIVE, ACTIVE);
        assertThat(accounts.getRequestCount()).isEqualTo(1);
    }

    @Test
    void emptyOrNonBooleanResponsesKeepAccessUnknown() {
        accounts.enqueue(new MockResponse().setResponseCode(204));
        accounts.enqueue(new MockResponse().addHeader("Content-Type", "application/json")
                .setBody("{\"disabled\":\"false\"}"));
        assertThat(decide("empty-response")).isEqualTo(UNAVAILABLE);
        assertThat(decide("wrong-type")).isEqualTo(UNAVAILABLE);
        assertThat(decide("")).isEqualTo(UNAVAILABLE);
        assertThat(accounts.getRequestCount()).isEqualTo(2);
    }

    private DisabledAccountGatewayFilter.AccessDecision decide(String subject) {
        return filter.decideAccess(subject, "fixture-token").block(Duration.ofSeconds(4));
    }

    private static MockResponse status(boolean disabled) {
        return new MockResponse().addHeader("Content-Type", "application/json")
                .setBody("{\"disabled\":" + disabled + "}");
    }
}
