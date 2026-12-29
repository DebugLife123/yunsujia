package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestBody;

import java.util.UUID;

import static com.decoration.saas.SaasRevenueDtos.*;
import static com.decoration.saas.SaasDtos.Subscription;
import static com.decoration.saas.SaasDtos.AdminSubscriptionOrder;
import static com.decoration.saas.SaasDtos.AdminSubscriptionOrderDetail;
import static com.decoration.saas.SaasDtos.OrderStatus;
import static com.decoration.saas.SaasDtos.ReviewOrderRequest;
import java.util.List;

@RestController
@RequestMapping("/api/v1/admin/subscription/orders")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSubscriptionOrderController {
    private final SaasSubscriptionService service;

    private final SaasRevenueService revenue;

    public AdminSubscriptionOrderController(SaasSubscriptionService service, SaasRevenueService revenue) {
        this.service = service;
        this.revenue = revenue;
    }

    @GetMapping("/{orderId}/revenue")
    public ApiResponse<OrderRevenue> revenue(@PathVariable UUID orderId) {
        return ApiResponse.success(revenue.orderRevenue(orderId));
    }

    @PutMapping("/{orderId}/registered-region")
    public ApiResponse<OrderRevenue> setRegion(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt,
                                               @Valid @RequestBody RegisteredRegion request) {
        return ApiResponse.success(revenue.setCompanyRegion(orderId, UUID.fromString(jwt.getSubject()), request));
    }

    @PutMapping("/{orderId}/receipt")
    public ApiResponse<OrderRevenue> recordReceipt(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt,
                                                    @Valid @RequestBody RecordReceiptRequest request) {
        return ApiResponse.success(revenue.recordReceipt(orderId, UUID.fromString(jwt.getSubject()), request));
    }

    @GetMapping("/{orderId}/allocation-preview")
    public ApiResponse<SaasRevenueService.AllocationPreview> preview(@PathVariable UUID orderId) {
        return ApiResponse.success(revenue.previewAllocation(orderId));
    }

    @PostMapping("/{orderId}/allocation-preview/confirm")
    public ApiResponse<OrderRevenue> confirm(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt,
                                             @RequestBody SaasRevenueService.AllocationPreview preview) {
        return ApiResponse.success(revenue.retryAllocation(orderId, UUID.fromString(jwt.getSubject()), preview));
    }

    @PostMapping("/{orderId}/allocate-revenue")
    public ApiResponse<OrderRevenue> allocateRevenue(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(revenue.retryAllocation(orderId, UUID.fromString(jwt.getSubject())));
    }

    @PutMapping("/{orderId}/refund")
    public ApiResponse<OrderRevenue> recordRefund(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt,
                                                   @Valid @RequestBody RecordRefundRequest request) {
        return ApiResponse.success(revenue.recordRefund(orderId, UUID.fromString(jwt.getSubject()), request));
    }

    @GetMapping
    public ApiResponse<List<AdminSubscriptionOrder>> pending(@RequestParam(required = false) String query,
                                                              @RequestParam(required = false) OrderStatus status) {
        return ApiResponse.success(service.listAdminOrders(query, status));
    }

    @GetMapping("/{orderId}")
    public ApiResponse<AdminSubscriptionOrderDetail> detail(@PathVariable UUID orderId) {
        return ApiResponse.success(service.adminOrderDetail(orderId));
    }

    @PostMapping("/{orderId}/sandbox-confirm")
    public ApiResponse<Subscription> confirmSandbox(@PathVariable UUID orderId) {
        return ApiResponse.success(service.confirmSandbox(orderId));
    }

    @PostMapping("/{orderId}/review")
    public ApiResponse<AdminSubscriptionOrderDetail> review(@PathVariable UUID orderId,
                                                           @AuthenticationPrincipal Jwt jwt,
                                                           @Valid @RequestBody ReviewOrderRequest request) {
        return ApiResponse.success(service.reviewManualOrder(orderId, UUID.fromString(jwt.getSubject()), request));
    }
}
