package com.swiftdrop.apigateway.filter;

import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.security.core.context.ReactiveSecurityContextHolder;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Rejects requests from users an admin has disabled, even while their access token is still valid.
 * Asks Accounts ({@code GET /api/v1/users/me/access}) with the caller's own token and caches the answer per subject
 * for a short time, so a disable takes effect within the cache window instead of the token lifetime.
 * During an Accounts outage a known denial still applies. An expired or unknown allow must be confirmed
 * before a request using that identity proceeds.
 */
@Component
public class DisabledAccountGatewayFilter implements GlobalFilter, Ordered {

    private static final Logger log = LoggerFactory.getLogger(DisabledAccountGatewayFilter.class);
    private static final int MAX_CACHE_ENTRIES = 10_000;
    private static final Duration FAILURE_TTL = Duration.ofSeconds(5);

    enum AccessDecision { ACTIVE, DISABLED, UNAVAILABLE }

    private record CachedStatus(AccessDecision decision, long expiresAtMillis) { }

    private final boolean enabled;
    private final Duration ttl;
    private final WebClient accounts;
    private final Clock clock;
    private final MeterRegistry metrics;
    private final Map<String, CachedStatus> cache = new ConcurrentHashMap<>();
    private final Map<String, Mono<AccessDecision>> pending = new ConcurrentHashMap<>();

    @Autowired
    public DisabledAccountGatewayFilter(
            @Value("${swiftdrop.gateway.disabled-account-check.enabled:true}") boolean enabled,
            @Value("${swiftdrop.gateway.disabled-account-check.ttl-seconds:20}") long ttlSeconds,
            @Value("${ACCOUNTS_SERVICE_URL:http://localhost:8081}") String accountsUrl,
            MeterRegistry metrics) {
        this(enabled, ttlSeconds, WebClient.builder().baseUrl(accountsUrl).build(), Clock.systemUTC(), metrics);
    }

    DisabledAccountGatewayFilter(boolean enabled, long ttlSeconds, WebClient accounts, Clock clock, MeterRegistry metrics) {
        this.enabled = enabled;
        this.ttl = Duration.ofSeconds(Math.max(1, Math.min(ttlSeconds, 300)));
        this.accounts = accounts;
        this.clock = clock;
        this.metrics = metrics;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        if (!enabled) {
            return chain.filter(exchange);
        }
        return ReactiveSecurityContextHolder.getContext()
                .map(SecurityContext::getAuthentication)
                .filter(JwtAuthenticationToken.class::isInstance)
                .cast(JwtAuthenticationToken.class)
                .flatMap(auth -> decideAccess(auth.getToken().getSubject(), auth.getToken().getTokenValue())
                        .doOnNext(decision -> metrics.counter("swiftdrop.gateway.account.access",
                                "outcome", decision.name().toLowerCase(Locale.ROOT)).increment()))
                .defaultIfEmpty(AccessDecision.ACTIVE)
                .flatMap(decision -> switch (decision) {
                    case ACTIVE -> chain.filter(exchange);
                    case DISABLED -> reject(exchange);
                    case UNAVAILABLE -> unavailable(exchange);
                });
    }

    Mono<AccessDecision> decideAccess(String subject, String tokenValue) {
        if (subject == null || subject.isBlank()) {
            return Mono.just(AccessDecision.UNAVAILABLE);
        }
        return Mono.defer(() -> {
            CachedStatus cached = cache.get(subject);
            if (cached != null && cached.expiresAtMillis() > clock.millis()) {
                return Mono.just(cached.decision());
            }
            return pending.computeIfAbsent(subject, key -> Mono.defer(() -> readAccess(key, tokenValue))
                    // Remove the completed lookup before delivering its result to waiting requests.
                    .doOnTerminate(() -> pending.remove(key))
                    .cache());
        });
    }

    private Mono<AccessDecision> readAccess(String subject, String tokenValue) {
        // A result may have been published while the request waited to join the in-flight lookup.
        CachedStatus cached = cache.get(subject);
        if (cached != null && cached.expiresAtMillis() > clock.millis()) {
            return Mono.just(cached.decision());
        }
        return accounts.get()
                .uri("/api/v1/users/me/access")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenValue)
                .accept(MediaType.APPLICATION_JSON)
                .retrieve()
                .bodyToMono(JsonNode.class)
                .timeout(Duration.ofSeconds(2))
                .map(status -> {
                    JsonNode disabled = status.path("disabled");
                    if (!disabled.isBoolean()) return AccessDecision.UNAVAILABLE;
                    return disabled.booleanValue() ? AccessDecision.DISABLED : AccessDecision.ACTIVE;
                })
                .defaultIfEmpty(AccessDecision.UNAVAILABLE)
                .onErrorResume(error -> {
                    log.debug("Account access check unavailable: {}", error.getClass().getSimpleName());
                    return Mono.just(AccessDecision.UNAVAILABLE);
                })
                .map(decision -> {
                    boolean unavailable = decision == AccessDecision.UNAVAILABLE;
                    AccessDecision result = unavailable && cached != null && cached.decision() == AccessDecision.DISABLED
                            ? AccessDecision.DISABLED : decision;
                    remember(subject, result, unavailable ? FAILURE_TTL : ttl);
                    return result;
                });
    }

    private synchronized void remember(String subject, AccessDecision decision, Duration lifetime) {
        long now = clock.millis();
        if (!cache.containsKey(subject) && cache.size() >= MAX_CACHE_ENTRIES) {
            cache.values().removeIf(entry -> entry.expiresAtMillis() <= now && entry.decision() != AccessDecision.DISABLED);
            if (cache.size() >= MAX_CACHE_ENTRIES) {
                cache.keySet().stream().findFirst().ifPresent(cache::remove);
            }
        }
        cache.put(subject, new CachedStatus(decision, now + lifetime.toMillis()));
    }

    private Mono<Void> unavailable(ServerWebExchange exchange) {
        ServerHttpResponse response = exchange.getResponse();
        response.setStatusCode(HttpStatus.SERVICE_UNAVAILABLE);
        response.getHeaders().setContentType(MediaType.APPLICATION_PROBLEM_JSON);
        response.getHeaders().set(HttpHeaders.RETRY_AFTER, Long.toString(FAILURE_TTL.toSeconds()));
        String body = "{\"type\":\"about:blank\",\"title\":\"Account access check unavailable\",\"status\":503,"
                + "\"detail\":\"Access could not be confirmed. Try again shortly.\"}";
        return response.writeWith(Mono.just(response.bufferFactory().wrap(body.getBytes(StandardCharsets.UTF_8))));
    }

    private Mono<Void> reject(ServerWebExchange exchange) {
        ServerHttpResponse response = exchange.getResponse();
        response.setStatusCode(HttpStatus.UNAUTHORIZED);
        response.getHeaders().setContentType(MediaType.valueOf("application/problem+json"));
        response.getHeaders().set(HttpHeaders.WWW_AUTHENTICATE, "Bearer error=\"invalid_token\", error_description=\"account disabled\"");
        String body = "{\"type\":\"about:blank\",\"title\":\"Account disabled\",\"status\":401,"
                + "\"detail\":\"This account has been disabled. Contact support if you think this is a mistake.\"}";
        DataBuffer buffer = response.bufferFactory().wrap(body.getBytes(StandardCharsets.UTF_8));
        return response.writeWith(Mono.just(buffer));
    }

    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE + 30;
    }
}
