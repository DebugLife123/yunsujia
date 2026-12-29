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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasRevenueDtos.*;

@RestController
@RequestMapping("/api/v1/admin/resellers")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class ResellerTerritoryController {
    private final ResellerTerritoryReviewService reviews;
    private final SaasRevenueService revenue;

    public ResellerTerritoryController(ResellerTerritoryReviewService reviews, SaasRevenueService revenue) {
        this.reviews = reviews;
        this.revenue = revenue;
    }

    @GetMapping("/territory-reviews")
    public ApiResponse<ResellerTerritoryReviewService.ReviewPage> pending(@RequestParam(defaultValue = "1") int page) {
        return ApiResponse.success(reviews.pending(page));
    }

    @PutMapping("/territory-reviews/{territoryId}")
    public ApiResponse<ResellerTerritoryAssignment> resolve(@PathVariable UUID territoryId,
                                                            @AuthenticationPrincipal Jwt jwt,
                                                            @Valid @RequestBody ResellerTerritoryReviewService.ResolveRequest request) {
        return ApiResponse.success(reviews.resolve(territoryId, UUID.fromString(jwt.getSubject()), request));
    }

    @GetMapping("/{resellerId}/territory")
    public ApiResponse<ResellerTerritory> territory(@PathVariable UUID resellerId) {
        return ApiResponse.success(revenue.territory(resellerId));
    }

    @GetMapping("/{resellerId}/territories")
    public ApiResponse<List<TerritoryArchiveRow>> territories(@PathVariable UUID resellerId) {
        return ApiResponse.success(revenue.territories(resellerId));
    }

    @PostMapping("/{resellerId}/territories")
    public ApiResponse<ResellerTerritoryAssignment> add(@PathVariable UUID resellerId,
                                                        @AuthenticationPrincipal Jwt jwt,
                                                        @Valid @RequestBody CreateTerritoryAssignmentRequest request) {
        return ApiResponse.success(revenue.addTerritory(resellerId, UUID.fromString(jwt.getSubject()), request));
    }

    @PutMapping("/{resellerId}/territories/{territoryId}/end")
    public ApiResponse<Void> end(@PathVariable UUID resellerId, @PathVariable UUID territoryId,
                                 @AuthenticationPrincipal Jwt jwt,
                                 @Valid @RequestBody EndTerritoryAssignmentRequest request) {
        revenue.endTerritory(resellerId, territoryId, UUID.fromString(jwt.getSubject()), request);
        return ApiResponse.success(null);
    }

    @PutMapping("/{resellerId}/territory")
    public ApiResponse<ResellerTerritory> set(@PathVariable UUID resellerId,
                                              @AuthenticationPrincipal Jwt jwt,
                                              @Valid @RequestBody ResellerTerritory request) {
        return ApiResponse.success(revenue.setTerritory(resellerId, UUID.fromString(jwt.getSubject()), request));
    }
}
