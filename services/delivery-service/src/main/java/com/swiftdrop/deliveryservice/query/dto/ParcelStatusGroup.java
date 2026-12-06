package com.swiftdrop.deliveryservice.query.dto;

import com.swiftdrop.deliveryservice.core.ParcelStatus;

import java.util.Arrays;
import java.util.List;

/** Status groups available to the parcel list without changing a caller's authorized scope. */
public enum ParcelStatusGroup {
    ACTIVE(false),
    COMPLETED(true);

    private final List<ParcelStatus> statuses;

    ParcelStatusGroup(boolean terminal) {
        this.statuses = Arrays.stream(ParcelStatus.values())
                .filter(status -> status.isTerminal() == terminal)
                .toList();
    }

    public List<ParcelStatus> statuses() {
        return statuses;
    }
}
