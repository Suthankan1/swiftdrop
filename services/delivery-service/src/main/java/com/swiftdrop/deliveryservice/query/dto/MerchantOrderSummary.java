package com.swiftdrop.deliveryservice.query.dto;

import com.swiftdrop.deliveryservice.core.Parcel;
import com.swiftdrop.deliveryservice.core.ParcelStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record MerchantOrderSummary(
        UUID parcelId,
        String trackingNumber,
        ParcelStatus currentStatus,
        BigDecimal weightKg,
        long feeMinorUnits,
        String currency,
        Instant createdAt,
        Instant lastStatusUpdate
) {
    public static MerchantOrderSummary fromParcel(Parcel parcel) {
        Instant updatedAt = parcel.getUpdatedAt() == null ? parcel.getCreatedAt() : parcel.getUpdatedAt();
        long amount = parcel.getAmountMinorUnits() == null ? 0L : parcel.getAmountMinorUnits();
        return new MerchantOrderSummary(parcel.getParcelId(), parcel.getTrackingNumber(), parcel.getStatus(),
                parcel.getWeightKg(), amount, parcel.getCurrency(), parcel.getCreatedAt(), updatedAt);
    }
}
