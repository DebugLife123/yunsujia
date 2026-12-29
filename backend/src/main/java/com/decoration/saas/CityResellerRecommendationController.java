package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

import static com.decoration.saas.CityResellerRecommendationService.*;

@RestController
public class CityResellerRecommendationController {
    private static final String PORTAL = "/api/v1/reseller/city-recommendations";
    private static final String ADMIN = "/api/v1/admin/saas/city-recommendations";
    private final CityResellerRecommendationService service;

    public CityResellerRecommendationController(CityResellerRecommendationService service) {
        this.service = service;
    }

    @GetMapping(PORTAL)
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<PortalPage> own(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue = "1") int page) {
        return ApiResponse.success(service.own(actor(jwt), page));
    }

    @PostMapping(PORTAL)
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<Recommendation> submit(@AuthenticationPrincipal Jwt jwt,
                                               @RequestHeader("Idempotency-Key") UUID key,
                                               @Valid @RequestBody SubmitRequest request) {
        return ApiResponse.success(service.submit(actor(jwt), key, request));
    }

    @GetMapping(ADMIN)
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<Page> adminList(@RequestParam(required = false) Status status, @RequestParam(defaultValue = "1") int page) {
        return ApiResponse.success(service.adminList(status, page));
    }

    @PostMapping(ADMIN + "/{id}/review")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<Recommendation> review(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
                                               @Valid @RequestBody ReviewRequest request) {
        return ApiResponse.success(service.review(actor(jwt), id, request));
    }

    @PostMapping(ADMIN + "/{id}/activate")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<Recommendation> activate(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
                                                 @Valid @RequestBody ActivateRequest request) {
        return ApiResponse.success(service.activate(actor(jwt), id, request));
    }

    private static UUID actor(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
