package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
public class CompanyCreditController {
    private static final String BASE = "/api/v1/business/credits";
    private final CompanyCreditService accounts;
    private final CreditRechargeService orders;
    private final CreditPaymentGateway payments;

    public CompanyCreditController(CompanyCreditService accounts, CreditRechargeService orders, CreditPaymentGateway payments) {
        this.accounts = accounts;
        this.orders = orders;
        this.payments = payments;
    }

    public record Create(@Positive int credits, @Positive int expectedRate) {}

    @GetMapping(BASE)
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN','COMPANY_EDITOR','COMPANY_VIEWER')")
    public ApiResponse<CompanyCreditService.Account> account(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(accounts.account(company(jwt), jwt.getClaimAsStringList("roles").contains("COMPANY_ADMIN")));
    }

    @PostMapping(BASE + "/orders")
    @PreAuthorize("hasRole('COMPANY_ADMIN')")
    public ApiResponse<CreditRechargeService.Order> create(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") UUID key, @Valid @RequestBody Create request) {
        return ApiResponse.success(orders.createCompany(company(jwt), UUID.fromString(jwt.getSubject()),
                key.toString(), request.credits(), request.expectedRate()));
    }

    private static CreditRechargeService.Buyer buyer(Jwt jwt) {
        return new CreditRechargeService.Buyer(UUID.fromString(jwt.getSubject()), company(jwt));
    }

    @GetMapping(BASE + "/payment-channels")
    @PreAuthorize("hasRole('COMPANY_ADMIN')")
    public ApiResponse<java.util.List<CreditRechargeService.PaymentChannel>> channels() {
        return ApiResponse.success(payments.availableChannels().stream().toList());
    }

    @GetMapping(BASE + "/orders/{id}")
    @PreAuthorize("hasRole('COMPANY_ADMIN')")
    public ApiResponse<CreditRechargeService.Order> order(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return ApiResponse.success(orders.forBuyer(buyer(jwt), id));
    }

    @PostMapping(BASE + "/orders/{id}/pay")
    @PreAuthorize("hasRole('COMPANY_ADMIN')")
    public ApiResponse<CreditPaymentGateway.Checkout> pay(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @Valid @RequestBody CreditRechargeController.PaymentRequest request) {
        return ApiResponse.success(payments.start(buyer(jwt), id, request.channel(), request.mobile()));
    }

    @PostMapping(BASE + "/orders/{id}/check")
    @PreAuthorize("hasRole('COMPANY_ADMIN')")
    public ApiResponse<CreditRechargeService.Order> check(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return ApiResponse.success(payments.reconcile(buyer(jwt), id, false));
    }

    @PostMapping(BASE + "/orders/{id}/cancel")
    @PreAuthorize("hasRole('COMPANY_ADMIN')")
    public ApiResponse<CreditRechargeService.Order> cancel(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return ApiResponse.success(payments.reconcile(buyer(jwt), id, true));
    }

    @GetMapping("/api/v1/admin/credits/companies/{id}")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<CompanyCreditService.Account> inspect(@PathVariable UUID id) {
        return ApiResponse.success(accounts.account(id, true));
    }

    private static UUID company(Jwt jwt) {
        var id = jwt.getClaimAsString("companyId");
        if (id == null) throw new com.decoration.shared.api.BusinessApiException(
                org.springframework.http.HttpStatus.FORBIDDEN, "COMPANY_REQUIRED", "账号未关联企业");
        return UUID.fromString(id);
    }
}
