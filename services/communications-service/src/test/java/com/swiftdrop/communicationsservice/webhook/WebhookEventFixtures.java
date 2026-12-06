package com.swiftdrop.communicationsservice.webhook;

import com.swiftdrop.communicationsservice.consumer.event.ParcelStatusChangedEvent;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

public final class WebhookEventFixtures {

    private WebhookEventFixtures() {}

    public static String eventWireJson(ParcelStatusChangedEvent event) {
        ObjectNode node = JsonMapper.builder().build().valueToTree(event);
        node.put("occurredAt", event.occurredAt().toString());
        return node.toString();
    }

    public static void storeValidSnapshot(WebhookDelivery delivery) {
        delivery.setEventSnapshot("""
                {
                  "eventId": "%s",
                  "eventType": "parcel.status.changed.v1",
                  "schemaVersion": "1.0.0",
                  "aggregateId": "%s",
                  "aggregateType": "PARCEL",
                  "aggregateVersion": %d,
                  "occurredAt": "2026-11-18T09:00:00Z",
                  "correlationId": "fixture-correlation",
                  "producer": "delivery-operations",
                  "payload": {
                    "parcelId": "%s",
                    "trackingNumber": "SWD-20261118-TEST",
                    "oldStatus": "CREATED",
                    "newStatus": "PICKED_UP",
                    "merchantId": "%s"
                  }
                }
                """.formatted(delivery.getEventId(), delivery.getParcelId(), delivery.getStateVersion(),
                delivery.getParcelId(), delivery.getMerchantId()));
    }
}
