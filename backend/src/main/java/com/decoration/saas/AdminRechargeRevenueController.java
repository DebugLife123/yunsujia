package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/admin/credits/recharge-orders")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminRechargeRevenueController {
    private final SaasRevenueService revenue;

    public AdminRechargeRevenueController(SaasRevenueService revenue) {
        this.revenue = revenue;
    }

    @GetMapping("/revenue-exceptions")
    public ApiResponse<SaasRevenueService.RechargeExceptions> exceptions(@RequestParam(defaultValue="1") int page) {
        return ApiResponse.success(revenue.rechargeExceptions(page));
    }

    @GetMapping("/{id}/revenue")
    public ApiResponse<SaasRevenueService.RechargeRevenue> detail(@PathVariable UUID id) {
        return ApiResponse.success(revenue.rechargeRevenue(id));
    }

    @PutMapping("/{id}/registered-region")
    public ApiResponse<SaasRevenueService.RechargeRevenue> verifyRegion(@PathVariable UUID id,
            @AuthenticationPrincipal Jwt jwt, @jakarta.validation.Valid @RequestBody SaasRevenueDtos.RegisteredRegion request) {
        return ApiResponse.success(revenue.verifyRechargeRegion(id, UUID.fromString(jwt.getSubject()), request));
    }

    @PostMapping("/{id}/allocate-revenue")
    public ApiResponse<SaasRevenueService.RechargeRevenue> allocate(@PathVariable UUID id,
            @AuthenticationPrincipal Jwt jwt, @RequestBody SaasRevenueService.RechargeRevenue confirmation) {
        return ApiResponse.success(revenue.retryRecharge(id, confirmation, UUID.fromString(jwt.getSubject())));
    }
}
