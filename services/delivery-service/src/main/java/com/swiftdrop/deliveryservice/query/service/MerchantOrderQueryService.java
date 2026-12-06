package com.swiftdrop.deliveryservice.query.service;

import com.swiftdrop.deliveryservice.core.ParcelRepository;
import com.swiftdrop.deliveryservice.core.ParcelStatus;
import com.swiftdrop.deliveryservice.query.dto.MerchantOrderSummary;
import com.swiftdrop.deliveryservice.query.dto.PagedResponse;
import com.swiftdrop.deliveryservice.security.KeycloakRoleExtractor;
import com.swiftdrop.deliveryservice.security.merchant.AccountsUnavailableException;
import com.swiftdrop.deliveryservice.security.merchant.MerchantTenantResolver;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
@Transactional(readOnly = true)
public class MerchantOrderQueryService {
    private static final int MAX_PAGE_SIZE = 100;
    private static final int MAX_SEARCH_LENGTH = 64;
    private static final List<ParcelStatus> ALL_STATUSES = List.of(ParcelStatus.values());
    private static final List<ParcelStatus> ACTIVE_STATUSES = Arrays.stream(ParcelStatus.values())
            .filter(status -> !status.isTerminal())
            .toList();
    private static final Sort ORDER = Sort.by(Sort.Direction.DESC, "createdAt", "parcelId");

    private final MerchantTenantResolver tenantResolver;
    private final ParcelRepository parcels;

    public MerchantOrderQueryService(MerchantTenantResolver tenantResolver, ParcelRepository parcels) {
        this.tenantResolver = tenantResolver;
        this.parcels = parcels;
    }

    public PagedResponse<MerchantOrderSummary> listOrders(Jwt actor, int page, int size, String search, String status) {
        String subject = actor == null ? null : actor.getSubject();
        if (subject == null || subject.isBlank() || !KeycloakRoleExtractor.extractApprovedRoles(actor).contains("MERCHANT")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "An approved merchant account is required.");
        }
        if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Page must be nonnegative and size must be between 1 and 100.");
        }
        String term = search.strip().toLowerCase(Locale.ROOT);
        if (term.length() > MAX_SEARCH_LENGTH) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Search must be 64 characters or fewer.");
        }
        List<ParcelStatus> statuses = matchingStatuses(status);
        UUID merchantId;
        try {
            merchantId = tenantResolver.resolveMerchantTenant(subject)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN, "An approved merchant account is required."));
        } catch (AccountsUnavailableException failure) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Merchant account access cannot be confirmed.");
        }

        return PagedResponse.of(parcels.findMerchantOrders(merchantId, term, statuses, PageRequest.of(page, size, ORDER))
                .map(MerchantOrderSummary::fromParcel));
    }

    private static List<ParcelStatus> matchingStatuses(String status) {
        return switch (status) {
            case "ALL" -> ALL_STATUSES;
            case "ACTIVE" -> ACTIVE_STATUSES;
            default -> {
                try {
                    yield List.of(ParcelStatus.valueOf(status));
                } catch (IllegalArgumentException invalid) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported parcel status.");
                }
            }
        };
    }
}
