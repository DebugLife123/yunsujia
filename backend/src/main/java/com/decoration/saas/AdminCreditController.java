package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;
import java.util.List;

import static com.decoration.saas.CreditDtos.*;

@RestController
@RequestMapping("/api/v1/admin/credits")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminCreditController {
    private final PersonalCreditService service;
    private final com.decoration.auth.PlatformContactService platformSettings;

    public AdminCreditController(PersonalCreditService service, com.decoration.auth.PlatformContactService platformSettings) { this.service = service; this.platformSettings = platformSettings; }

    @GetMapping("/recharge-rate")
    public ApiResponse<RechargeRate> rechargeRate() {
        return ApiResponse.success(new RechargeRate(platformSettings.creditRechargeRate()));
    }

    @PutMapping("/recharge-rate")
    public ApiResponse<RechargeRate> updateRechargeRate(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody UpdateRechargeRate request) {
        return ApiResponse.success(new RechargeRate(platformSettings.updateCreditRechargeRate(
                UUID.fromString(jwt.getSubject()), request.creditsPerYuan())));
    }

    public record RechargeRate(int creditsPerYuan) { }
    public record UpdateRechargeRate(@NotNull @Min(1) @Max(10000) Integer creditsPerYuan) { }

    @GetMapping("/users")
    public ApiResponse<List<AdminCreditUser>> users(@RequestParam(required = false) String query) {
        return ApiResponse.success(service.listUsers(query));
    }

    @PostMapping("/users/{userId}/grant")
    public ApiResponse<CreditSummary> grant(@PathVariable UUID userId, @Valid @RequestBody GrantCreditsRequest request) {
        return ApiResponse.success(service.grant(userId, request.units(), request.note()));
    }
}
