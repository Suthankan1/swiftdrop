package com.swiftdrop.deliveryservice.assignment.dto;

import com.swiftdrop.deliveryservice.assignment.DeliveryAssignment;
import com.swiftdrop.deliveryservice.core.Parcel;
import com.swiftdrop.deliveryservice.core.ParcelStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record CourierWorkloadItem(
        UUID assignmentId,
        UUID parcelId,
        Instant assignedAt,
        boolean active,
        ParcelSummary parcel
) {
    public static CourierWorkloadItem from(DeliveryAssignment assignment, Parcel parcel) {
        ParcelSummary summary = parcel == null ? null : new ParcelSummary(
                parcel.getTrackingNumber(), parcel.getStatus(), parcel.getPickupAddress(),
                parcel.getDropoffAddress(), parcel.getWeightKg());
        return new CourierWorkloadItem(assignment.getAssignmentId(), assignment.getParcelId(),
                assignment.getAssignedAt(), assignment.isActive(), summary);
    }

    public record ParcelSummary(
            String trackingNumber,
            ParcelStatus currentStatus,
            String pickupAddress,
            String dropoffAddress,
            BigDecimal weightKg
    ) {
    }
}
