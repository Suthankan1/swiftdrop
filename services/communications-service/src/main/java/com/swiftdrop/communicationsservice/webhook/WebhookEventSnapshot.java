package com.swiftdrop.communicationsservice.webhook;

import com.swiftdrop.communicationsservice.consumer.EventValidationException;
import com.swiftdrop.communicationsservice.consumer.ParcelLifecycleEventParser;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.util.Objects;

/** Validates that the outbound event belongs to the job and retains the original v1 wire representation. */
public final class WebhookEventSnapshot {

    public static final String RECOVERY_REASON =
            "Original parcel event is missing or invalid. Recover the original event before replaying.";
    private static final ParcelLifecycleEventParser PARSER = new ParcelLifecycleEventParser(JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build());

    private WebhookEventSnapshot() {}

    public static boolean matches(WebhookDelivery delivery, String snapshot) {
        if (delivery.getParcelId() == null || delivery.getStateVersion() == null) return false;
        try {
            var event = PARSER.parseAndValidateSnapshot(delivery.getParcelId().toString(), snapshot);
            return event.eventId().equals(delivery.getEventId())
                    && event.aggregateVersion().longValue() == delivery.getStateVersion().longValue()
                    && Objects.equals(event.payload().merchantId(), delivery.getMerchantId());
        } catch (EventValidationException ex) {
            return false;
        }
    }

    public static boolean needsRecovery(WebhookDelivery delivery) {
        return delivery.getStatus() == WebhookDeliveryStatus.FAILED && !matches(delivery, delivery.getEventSnapshot());
    }
}
