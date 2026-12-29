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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

import static com.decoration.saas.SaasRevenueDtos.*;

@RestController
@RequestMapping("/api/v1/admin/saas/revenue-policy")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSaasRevenuePolicyController {
    private final SaasRevenueService revenue;

    public AdminSaasRevenuePolicyController(SaasRevenueService revenue) {
        this.revenue = revenue;
    }

    @GetMapping
    public ApiResponse<RevenuePolicyWorkspace> workspace() {
        return ApiResponse.success(revenue.policyWorkspace());
    }

    @PostMapping("/draft")
    public ApiResponse<RevenuePolicy> createDraft(@AuthenticationPrincipal Jwt jwt,
                                                   @Valid @RequestBody SaveRevenuePolicyRequest request) {
        return ApiResponse.success(revenue.saveDraft(UUID.fromString(jwt.getSubject()), request));
    }

    @PutMapping("/draft/{draftId}")
    public ApiResponse<RevenuePolicy> updateDraft(@PathVariable UUID draftId, @AuthenticationPrincipal Jwt jwt,
                                                   @Valid @RequestBody SaveRevenuePolicyRequest request) {
        return ApiResponse.success(revenue.updateDraft(draftId, UUID.fromString(jwt.getSubject()), request));
    }

    @PostMapping("/draft/{draftId}/publish")
    public ApiResponse<RevenuePolicy> publishDraft(@PathVariable UUID draftId, @AuthenticationPrincipal Jwt jwt,
                                                    @Valid @RequestBody PublishRevenuePolicyRequest request) {
        return ApiResponse.success(revenue.publishDraft(draftId, UUID.fromString(jwt.getSubject()), request));
    }
}
