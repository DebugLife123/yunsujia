package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

import static com.decoration.saas.ResellerDtos.*;
import static com.decoration.saas.SaasRevenueDtos.*;
import static com.decoration.saas.SaasDtos.*;

@RestController
@RequestMapping("/api/v1/reseller")
@PreAuthorize("hasRole('RESELLER_ADMIN')")
public class ResellerPortalController {
    private final ResellerService service;
    private final SaasSubscriptionService subscriptions;

    private final SaasRevenueService revenue;
    private final SaasSettlementService settlements;
    private final SaasSettlementReceiptService receipts;
    private final ResellerOperationsService operations;

    public ResellerPortalController(ResellerService service, SaasSubscriptionService subscriptions,
                                    SaasRevenueService revenue, SaasSettlementService settlements,
                                    ResellerOperationsService operations, SaasSettlementReceiptService receipts) {
        this.receipts = receipts;
        this.service = service;
        this.subscriptions = subscriptions;
        this.revenue = revenue;
        this.settlements = settlements;
        this.operations = operations;
    }

    @GetMapping("/renewal-trends")
    public ApiResponse<ResellerOperationsService.Trends> trends(@AuthenticationPrincipal Jwt jwt,
            @RequestParam String month, @RequestParam(defaultValue = "false") boolean own) {
        return ApiResponse.success(operations.trends(month,"","",
                revenue.activeResellerId(UUID.fromString(jwt.getSubject())),own));
    }

    @GetMapping("/monthly-performance")
    public ApiResponse<ResellerOperationsService.Performance> performance(@AuthenticationPrincipal Jwt jwt,
            @RequestParam String month) {
        return ApiResponse.success(operations.performance(revenue.activeResellerId(UUID.fromString(jwt.getSubject())), month));
    }

    @GetMapping("/monthly-withdrawals")
    public ApiResponse<java.util.List<SaasSettlementService.ReportWithdrawal>> monthlyWithdrawals(
            @AuthenticationPrincipal Jwt jwt, @RequestParam String month) {
        return ApiResponse.success(settlements.monthlyWithdrawals(month,
                revenue.activeResellerId(UUID.fromString(jwt.getSubject()))));
    }

    @GetMapping("/revenue/withdrawals")
    public ApiResponse<SaasSettlementDtos.Wallet> wallet(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(settlements.wallet(UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/revenue/withdrawals")
    public ApiResponse<SaasSettlementDtos.Withdrawal> withdraw(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") UUID key, @Valid @RequestBody SaasSettlementDtos.ApplyWithdrawal request) {
        return ApiResponse.success(settlements.withdraw(UUID.fromString(jwt.getSubject()), key, request));
    }

    @PostMapping("/revenue/account-changes")
    public ApiResponse<SaasSettlementDtos.Wallet> requestAccount(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody SaasSettlementDtos.AccountChange request) {
        return ApiResponse.success(settlements.requestAccount(UUID.fromString(jwt.getSubject()), request));
    }

    @PostMapping("/revenue/settlement-bill/disputes")
    public ApiResponse<SaasSettlementDtos.PortalBill> dispute(@AuthenticationPrincipal Jwt jwt,
            @RequestParam String month, @Valid @RequestBody SaasSettlementDtos.SubmitDispute request) {
        return ApiResponse.success(settlements.dispute(UUID.fromString(jwt.getSubject()), month, request));
    }

    @GetMapping("/revenue/settlement-bill/receipts/{receiptId}")
    public org.springframework.http.ResponseEntity<org.springframework.core.io.Resource> receipt(
            @AuthenticationPrincipal Jwt jwt, @RequestParam String month, @PathVariable UUID receiptId) {
        var reseller = revenue.activeResellerId(UUID.fromString(jwt.getSubject()));
        return SaasSettlementReceiptService.attachment(
                receipts.ownReceipt(reseller, SaasSettlementService.settlementMonth(month), receiptId), true);
    }

    @GetMapping("/revenue/settlement-bill")
    public ApiResponse<SaasSettlementDtos.PortalBill> settlementBill(@AuthenticationPrincipal Jwt jwt,
                                                                    @RequestParam String month) {
        return ApiResponse.success(settlements.portalBill(UUID.fromString(jwt.getSubject()), month));
    }

    @GetMapping("/revenue/overview")
    public ApiResponse<RevenueOverview> revenueOverview(@AuthenticationPrincipal Jwt jwt,
                                                        @RequestParam(required = false) String month) {
        return ApiResponse.success(revenue.overview(UUID.fromString(jwt.getSubject()), month));
    }

    @GetMapping("/revenue/entries")
    public ApiResponse<RevenuePage> revenueEntries(@AuthenticationPrincipal Jwt jwt,
                                                    @RequestParam(required = false) String month,
                                                    @RequestParam(defaultValue = "1") int page,
                                                    @RequestParam(defaultValue = "ALL") IncomeSource source) {
        return ApiResponse.success(revenue.entries(UUID.fromString(jwt.getSubject()), month, page, source));
    }

    @GetMapping("/revenue/statement")
    public ApiResponse<SaasSettlementService.Statement> statement(@AuthenticationPrincipal Jwt jwt,
            @RequestParam String month, @RequestParam StatementType type,
            @RequestParam(defaultValue = "ALL") IncomeSource source) {
        return ApiResponse.success(settlements.statement(UUID.fromString(jwt.getSubject()), month, type, source));
    }

    @GetMapping("/level")
    public ApiResponse<ResellerLevel> level(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.level(UUID.fromString(jwt.getSubject())));
    }

    @GetMapping("/dashboard")
    public ApiResponse<ResellerDashboard> dashboard(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.dashboard(UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/companies/{companyId}/handover-request")
    public ApiResponse<Void> requestHandover(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID companyId,
            @Valid @RequestBody RequestHandover request) {
        service.requestHandover(UUID.fromString(jwt.getSubject()),companyId,request);
        return ApiResponse.success(null);
    }

    @GetMapping("/companies/{companyId}/follow-ups")
    public ApiResponse<FollowUpPage> followUps(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID companyId,
                                               @RequestParam(required = false) UUID before) {
        return ApiResponse.success(service.followUps(UUID.fromString(jwt.getSubject()), companyId, before));
    }

    @PutMapping("/companies/{companyId}/follow-ups/{recordId}")
    public ApiResponse<FollowUpRecord> saveFollowUp(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID companyId,
                                                   @PathVariable UUID recordId,
                                                   @Valid @RequestBody SaveFollowUpRequest request) {
        return ApiResponse.success(service.saveFollowUp(UUID.fromString(jwt.getSubject()), companyId, recordId, request));
    }

    @GetMapping("/companies/{companyId}/renewals")
    public ApiResponse<ResellerRenewals> renewals(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID companyId) {
        return ApiResponse.success(subscriptions.resellerRenewals(UUID.fromString(jwt.getSubject()), companyId));
    }

    @PostMapping("/companies/{companyId}/renewals")
    public ApiResponse<SubscriptionOrder> renew(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID companyId,
                                                  @RequestHeader("Idempotency-Key") UUID idempotencyKey,
                                                  @Valid @RequestBody ResellerRenewalRequest request) {
        return ApiResponse.success(subscriptions.createResellerRenewal(UUID.fromString(jwt.getSubject()), companyId,
                request, idempotencyKey));
    }
}
