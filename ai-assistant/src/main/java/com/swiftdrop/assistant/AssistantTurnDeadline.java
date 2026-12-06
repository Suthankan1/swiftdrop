package com.swiftdrop.assistant;

import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** One monotonic deadline shared by every model and tool request in a chat turn. */
final class AssistantTurnDeadline {

    static final class Expired extends RuntimeException { }

    private final long expiresAt;

    AssistantTurnDeadline(Duration timeout) {
        expiresAt = System.nanoTime() + timeout.toNanos();
    }

    void check() {
        remainingNanos();
    }

    HttpResponse<String> send(HttpClient client, HttpRequest request, Duration requestTimeout)
            throws IOException, InterruptedException {
        long requestStarted = System.nanoTime();
        check();
        // A request timeout alone may leave us waiting for a response body after headers arrive.
        var response = client.sendAsync(request, HttpResponse.BodyHandlers.ofString());
        try {
            long requestRemaining = requestTimeout.toNanos() - (System.nanoTime() - requestStarted);
            HttpResponse<String> completed = response.get(
                    Math.min(remainingNanos(), requestRemaining), TimeUnit.NANOSECONDS);
            check();
            return completed;
        } catch (TimeoutException e) {
            check();
            throw new HttpTimeoutException("Upstream request timed out");
        } catch (ExecutionException e) {
            check();
            if (e.getCause() instanceof IOException failure) throw failure;
            throw new IOException("Upstream request failed", e.getCause());
        } finally {
            if (!response.isDone()) response.cancel(true);
        }
    }

    private long remainingNanos() {
        long remaining = expiresAt - System.nanoTime();
        if (remaining <= 0) throw new Expired();
        return remaining;
    }
}
