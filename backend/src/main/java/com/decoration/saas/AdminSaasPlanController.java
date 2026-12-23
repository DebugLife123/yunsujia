package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;

import static com.decoration.saas.SaasDtos.Plan;
import static com.decoration.saas.SaasDtos.UpdatePlanRequest;

@RestController
@RequestMapping("/api/v1/admin/saas/plans")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSaasPlanController {
    private final SaasSubscriptionService service;

    public AdminSaasPlanController(SaasSubscriptionService service) { this.service = service; }

    @GetMapping
    public ApiResponse<List<Plan>> list() { return ApiResponse.success(service.listAdminPlans()); }

    @PutMapping("/{code}")
    public ApiResponse<Plan> update(@AuthenticationPrincipal Jwt jwt, @PathVariable String code, @Valid @RequestBody UpdatePlanRequest request) {
        return ApiResponse.success(service.updatePlan(UUID.fromString(jwt.getSubject()), code, request));
    }
}
