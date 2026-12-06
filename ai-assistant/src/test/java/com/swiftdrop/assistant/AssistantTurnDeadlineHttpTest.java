package com.swiftdrop.assistant;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class AssistantTurnDeadlineHttpTest {

    private static final String CHAT = "/api/v1/assistant/chat";
    private static final String ASK = "{\"messages\":[{\"role\":\"user\",\"text\":\"How do I send a parcel?\"}]}";
    private static final String TRACKING = "SWD-20261108-ABCD1234";
    private static final String MODEL_TOOL_REPLY = """
            {"candidates":[{"content":{"role":"model","parts":[
              {"functionCall":{"name":"track_parcel","args":{"trackingNumber":"%s"}}},
              {"functionCall":{"name":"list_zones","args":{}}}
            ]}}]}
            """.formatted(TRACKING);
    private static final String MODEL_TEXT_REPLY =
            "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"SwiftDrop test reply.\"}]}}]}";
    private static final ScheduledExecutorService DELAYS = Executors.newSingleThreadScheduledExecutor();
    private static final AtomicInteger MODEL_CALLS = new AtomicInteger();
    private static final AtomicInteger TRACKING_CALLS = new AtomicInteger();
    private static final AtomicInteger ZONE_CALLS = new AtomicInteger();
    private static final HttpServer UPSTREAM = startUpstream();

    @Autowired
    MockMvc mvc;

    @DynamicPropertySource
    static void assistantConfiguration(DynamicPropertyRegistry registry) {
        String url = "http://127.0.0.1:" + UPSTREAM.getAddress().getPort();
        registry.add("swiftdrop.assistant.gemini-api-key", () -> "fixture-key");
        registry.add("swiftdrop.assistant.gemini-base-url", () -> url);
        registry.add("swiftdrop.assistant.delivery-url", () -> url);
        registry.add("swiftdrop.assistant.pricing-url", () -> url);
        registry.add("swiftdrop.assistant.turn-timeout", () -> "2s");
    }

    private static HttpServer startUpstream() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1beta/models/", exchange -> {
                String request = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                if (request.contains("healthy fixture")) {
                    respondAfter(exchange, MODEL_TEXT_REPLY, 0);
                } else if (request.contains("slow model body")) {
                    respondAfter(exchange, MODEL_TEXT_REPLY, 5000);
                } else {
                    MODEL_CALLS.incrementAndGet();
                    respondAfter(exchange, MODEL_TOOL_REPLY, 600);
                }
            });
            server.createContext("/api/v1/tracking/" + TRACKING, exchange -> {
                TRACKING_CALLS.incrementAndGet();
                respondAfter(exchange, "{\"currentStatus\":\"IN_TRANSIT\"}", 1700);
            });
            server.createContext("/api/v1/zones", exchange -> {
                ZONE_CALLS.incrementAndGet();
                respondAfter(exchange, "{\"zones\":[]}", 0);
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void respondAfter(HttpExchange exchange, String body, int milliseconds) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, bytes.length);
        DELAYS.schedule(() -> {
            try (exchange) {
                exchange.getResponseBody().write(bytes);
            } catch (IOException ignored) {
                // The deadline can close the request before the fake server writes its response.
            }
        }, milliseconds, TimeUnit.MILLISECONDS);
    }

    @AfterAll
    static void stopUpstream() {
        UPSTREAM.stop(0);
        DELAYS.shutdownNow();
    }

    @Test
    void sharesTheDeadlineBetweenModelAndToolBodiesAndSkipsLaterCalls() throws Exception {
        mvc.perform(post(CHAT).contentType(MediaType.APPLICATION_JSON).content(ASK))
                .andExpect(status().isGatewayTimeout())
                .andExpect(jsonPath("$.title").value("Assistant turn timed out"))
                .andExpect(jsonPath("$.detail").value(
                        "The AI assistant took too long to answer. SwiftDrop keyword help is available."));
        assertThat(MODEL_CALLS.get()).isOne();
        assertThat(TRACKING_CALLS.get()).isOne();
        assertThat(ZONE_CALLS.get()).isZero();
    }

    @Test
    void timesOutAfterModelHeadersAndAllowsTheNextTurn() throws Exception {
        mvc.perform(post(CHAT).contentType(MediaType.APPLICATION_JSON)
                        .content(ASK.replace("How do I send a parcel?", "slow model body")))
                .andExpect(status().isGatewayTimeout());
        mvc.perform(post(CHAT).contentType(MediaType.APPLICATION_JSON)
                        .content(ASK.replace("How do I send a parcel?", "healthy fixture")))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.reply").value("SwiftDrop test reply."));
    }
}
