package com.swiftdrop.deliveryservice.query.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonUnwrapped;

/** A parcel page with the server-applied status group, when requested. */
public record ParcelListResponse(
        @JsonUnwrapped PagedResponse<ParcelDetailResponse> page,
        @JsonInclude(JsonInclude.Include.NON_NULL) ParcelStatusGroup statusGroup
) {
}
