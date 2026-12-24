package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.Min;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;
import org.springframework.http.MediaType;
import org.springframework.util.MultiValueMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
public class CreditRechargeController {
    private static final Logger log = LoggerFactory.getLogger(CreditRechargeController.class);
    private final CreditRechargeService service;
    private final CreditPaymentGateway payments;
    private final CreditPaymentSettings settings;

    public CreditRechargeController(CreditRechargeService service, CreditPaymentGateway payments, CreditPaymentSettings settings) {
        this.service = service;
        this.payments = payments;
        this.settings = settings;
    }

    public record CreateRequest(@Min(1) int credits) { }
    public record ConfirmRequest(@NotBlank @Size(min = 6, max = 160) String paymentReference) { }
    public record PaymentRequest(@NotNull CreditRechargeService.PaymentChannel channel, boolean mobile) { }
    public record SubscriptionRequest(@NotBlank @Size(max = 32) String planId) { }

    @GetMapping("/api/v1/credits/payment-channels")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<List<CreditRechargeService.PaymentChannel>> channels() {
        return ApiResponse.success(payments.availableChannels());
    }

    @GetMapping("/api/v1/credits/test-product")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CreditRechargeService.TestProduct> testProduct() {
        return ApiResponse.success(service.testProduct());
    }

    @PostMapping("/api/v1/credits/test-product-orders")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CreditRechargeService.Order> createTestOrder(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 160) String key) {
        return ApiResponse.success(service.createTestOrder(UUID.fromString(jwt.getSubject()), key));
    }

    @GetMapping("/api/v1/credits/subscription-offers")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<List<CreditRechargeService.SubscriptionOffer>> subscriptionOffers() {
        return ApiResponse.success(service.subscriptionOffers());
    }

    @PostMapping("/api/v1/credits/subscription-orders")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CreditRechargeService.Order> createSubscriptionOrder(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 160) String key,
            @Valid @RequestBody SubscriptionRequest request) {
        return ApiResponse.success(service.createSubscriptionOrder(UUID.fromString(jwt.getSubject()), request.planId(), key));
    }

    @PostMapping("/api/v1/credits/recharge-orders/{id}/pay")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CreditPaymentGateway.Checkout> pay(@AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID id, @Valid @RequestBody PaymentRequest request) {
        return ApiResponse.success(payments.start(UUID.fromString(jwt.getSubject()), id, request.channel(), request.mobile()));
    }

    @GetMapping("/api/v1/admin/credits/payment-settings")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<CreditPaymentSettings.View> paymentSettings() { return ApiResponse.success(settings.view()); }

    @PutMapping("/api/v1/admin/credits/payment-settings")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<CreditPaymentSettings.View> savePaymentSettings(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody CreditPaymentSettings.Edit edit) {
        return ApiResponse.success(settings.save(UUID.fromString(jwt.getSubject()), edit));
    }

    @PostMapping({CreditPaymentGateway.CALLBACK_PATH + "/wechat",
            CreditPaymentGateway.CALLBACK_PATH + "/wechat/{revision:[0-9]+}"})
    public ResponseEntity<?> wechatNotify(
            @PathVariable(required = false) Long revision,
            @RequestHeader("Wechatpay-Serial") String serial,
            @RequestHeader("Wechatpay-Timestamp") String timestamp,
            @RequestHeader("Wechatpay-Nonce") String nonce,
            @RequestHeader("Wechatpay-Signature") String signature,
            @RequestHeader(value = "Wechatpay-Signature-Type", required = false) String signType,
            @RequestBody String body) {
        try {
            var request = new com.wechat.pay.java.core.notification.RequestParam.Builder()
                    .serialNumber(serial).timestamp(timestamp).nonce(nonce)
                    .signature(signature).signType(signType).body(body).build();
            payments.acceptWechat(revision == null ? 0 : revision, request);
            return ResponseEntity.noContent().build();
        } catch (IllegalArgumentException | com.wechat.pay.java.core.exception.ValidationException invalid) {
            return ResponseEntity.badRequest().body(Map.of("code", "FAIL", "message", "Invalid payment notification"));
        }
    }

    @PostMapping(value = {CreditPaymentGateway.CALLBACK_PATH + "/alipay",
            CreditPaymentGateway.CALLBACK_PATH + "/alipay/{revision:[0-9]+}"},
            consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE, produces = MediaType.TEXT_PLAIN_VALUE)
    public String alipayNotify(@PathVariable(required = false) Long revision, @RequestParam MultiValueMap<String, String> form) {
        if (form.values().stream().anyMatch(values -> values.size() != 1)) return "failure";
        try {
            payments.acceptAlipay(revision == null ? 0 : revision, form.toSingleValueMap());
            return "success";
        } catch (Exception invalid) {
            log.warn("Alipay payment notification rejected ({})", invalid.getClass().getSimpleName());
            return "failure";
        }
    }

    @GetMapping("/api/v1/credits/recharge-orders")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<List<CreditRechargeService.Order>> mine(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.forUser(UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/api/v1/credits/recharge-orders")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CreditRechargeService.Order> create(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 160) String key,
            @Valid @RequestBody CreateRequest request) {
        return ApiResponse.success(service.create(UUID.fromString(jwt.getSubject()), key, request.credits()));
    }

    @PostMapping("/api/v1/credits/recharge-orders/{id}/cancel")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CreditRechargeService.Order> cancel(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return ApiResponse.success(service.cancel(UUID.fromString(jwt.getSubject()), id));
    }

    @GetMapping("/api/v1/admin/credits/recharge-orders")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<List<CreditRechargeService.Order>> all() { return ApiResponse.success(service.forAdmin()); }

    @PostMapping("/api/v1/admin/credits/recharge-orders/{id}/confirm")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<CreditRechargeService.Order> confirm(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody ConfirmRequest request) {
        return ApiResponse.success(service.confirmPaidAudited(UUID.fromString(jwt.getSubject()), id, request.paymentReference()));
    }
}
