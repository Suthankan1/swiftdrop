package com.swiftdrop.deliveryservice.query.controller;

import com.swiftdrop.deliveryservice.query.dto.MerchantOrderSummary;
import com.swiftdrop.deliveryservice.query.dto.PagedResponse;
import com.swiftdrop.deliveryservice.query.service.MerchantOrderQueryService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/merchant/parcels")
public class MerchantOrderQueryController {
    private final MerchantOrderQueryService orders;

    public MerchantOrderQueryController(MerchantOrderQueryService orders) {
        this.orders = orders;
    }

    @GetMapping
    public ResponseEntity<PagedResponse<MerchantOrderSummary>> listOrders(
            @AuthenticationPrincipal Jwt actor,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "ALL") String status) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(orders.listOrders(actor, page, size, q, status));
    }
}
