package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.http.ResponseEntity;
import org.springframework.http.MediaType;
import org.springframework.core.io.Resource;

import java.util.UUID;

import static com.decoration.saas.SaasSettlementDtos.*;

@RestController
@RequestMapping("/api/v1/admin/resellers/{resellerId}/settlement-bills/{month}")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSaasSettlementController {
    private final SaasSettlementService service;
    private final SaasSettlementReceiptService receipts;

    public AdminSaasSettlementController(SaasSettlementService service, SaasSettlementReceiptService receipts) {
        this.service = service; this.receipts = receipts;
    }

    @GetMapping
    public ApiResponse<Workspace> workspace(@PathVariable UUID resellerId, @PathVariable String month,
                                            @AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.workspace(resellerId, actor(jwt), month));
    }

    @PutMapping("/account")
    public ApiResponse<Workspace> account(@PathVariable UUID resellerId, @PathVariable String month,
                                          @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody PayoutAccount request) {
        return ApiResponse.success(service.saveAccount(resellerId, actor(jwt), month, request));
    }

    @PostMapping("/account/changes")
    public ApiResponse<Workspace> requestAccountChange(@PathVariable UUID resellerId, @PathVariable String month,
            @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody AccountChange request) {
        return ApiResponse.success(service.requestResellerAccount(resellerId, actor(jwt), month, request));
    }

    @PostMapping
    public ApiResponse<Workspace> generate(@PathVariable UUID resellerId, @PathVariable String month,
                                           @AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.generate(resellerId, actor(jwt), month));
    }

    @PostMapping("/refresh")
    public ApiResponse<Workspace> refresh(@PathVariable UUID resellerId, @PathVariable String month,
                                          @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ReviewRequest request) {
        return ApiResponse.success(service.refreshOrVoid(resellerId, actor(jwt), month, request, false));
    }

    @PostMapping("/payment-corrections")
    public ApiResponse<Workspace> correct(@PathVariable UUID resellerId, @PathVariable String month,
                                          @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody CorrectPayment request) {
        return ApiResponse.success(service.correctPayment(resellerId, actor(jwt), month, request));
    }

    @PostMapping("/changes/decision")
    public ApiResponse<Workspace> decide(@PathVariable UUID resellerId, @PathVariable String month,
                                         @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody DecideChange request) {
        return ApiResponse.success(service.decideChange(resellerId, actor(jwt), month, request));
    }

    @PostMapping("/void")
    public ApiResponse<Workspace> voidBill(@PathVariable UUID resellerId, @PathVariable String month,
                                           @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ReviewRequest request) {
        return ApiResponse.success(service.refreshOrVoid(resellerId, actor(jwt), month, request, true));
    }

    @PostMapping("/finance-review")
    public ApiResponse<Workspace> financeReview(@PathVariable UUID resellerId, @PathVariable String month,
                                                @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ReviewRequest request) {
        return ApiResponse.success(service.review(resellerId, actor(jwt), month, request, false));
    }

    @PostMapping("/manager-review")
    public ApiResponse<Workspace> managerReview(@PathVariable UUID resellerId, @PathVariable String month,
                                                @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ReviewRequest request) {
        return ApiResponse.success(service.review(resellerId, actor(jwt), month, request, true));
    }

    @PostMapping("/disputes/resolve")
    public ApiResponse<Workspace> resolve(@PathVariable UUID resellerId, @PathVariable String month,
                                          @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ResolveDispute request) {
        return ApiResponse.success(service.resolve(resellerId, actor(jwt), month, request));
    }

    @PostMapping("/payments")
    public ApiResponse<Workspace> recordPayment(@PathVariable UUID resellerId, @PathVariable String month,
                                                 @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody PaymentRequest request) {
        return ApiResponse.success(service.recordPayment(resellerId, actor(jwt), month, request));
    }

    @PostMapping(value = "/payment-receipt", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<SaasSettlementReceiptService.ReceiptInfo> uploadReceipt(@PathVariable UUID resellerId, @PathVariable String month,
                                                                                @RequestParam String reference, @RequestPart("file") MultipartFile file,
                                                                                @AuthenticationPrincipal Jwt jwt) {
        service.requireFinanceAccess(actor(jwt));
        return ApiResponse.success(receipts.upload(actor(jwt), resellerId, SaasSettlementService.settlementMonth(month), reference, file));
    }

    @GetMapping("/payment-receipt")
    public ResponseEntity<Resource> downloadReceipt(@PathVariable UUID resellerId, @PathVariable String month,
                                                     @RequestParam String reference) {
        return SaasSettlementReceiptService.attachment(receipts.download(resellerId, SaasSettlementService.settlementMonth(month), reference), false);
    }

    private static UUID actor(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
