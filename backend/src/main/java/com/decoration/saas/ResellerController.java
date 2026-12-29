package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static com.decoration.saas.ResellerDtos.*;
import static com.decoration.saas.SaasRevenueDtos.*;

@RestController
@RequestMapping("/api/v1/admin/resellers")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class ResellerController {
    private final ResellerService service;

    private final SaasRevenueService revenue;
    private final ResellerTerritoryReviewService territoryReviews;
    private final ResellerOperationsService operations;
    private final SaasSettlementService settlements;

    public ResellerController(ResellerService service, SaasRevenueService revenue,
                              ResellerTerritoryReviewService territoryReviews, ResellerOperationsService operations,
                              SaasSettlementService settlements) {
        this.service = service;
        this.revenue = revenue;
        this.territoryReviews = territoryReviews;
        this.operations = operations;
        this.settlements = settlements;
    }

    @PutMapping("/{resellerId}/targets/{month}")
    public ApiResponse<ResellerOperationsService.Target> saveTarget(@AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID resellerId, @PathVariable String month,
            @Valid @RequestBody ResellerOperationsService.Target target) {
        return ApiResponse.success(operations.saveTarget(UUID.fromString(jwt.getSubject()), resellerId, month, target));
    }

    @GetMapping("/monthly-withdrawals")
    public ApiResponse<List<SaasSettlementService.ReportWithdrawal>> monthlyWithdrawals(@RequestParam String month) {
        return ApiResponse.success(settlements.monthlyWithdrawals(month, null));
    }

    @GetMapping("/ranking")
    public ApiResponse<List<ResellerOperationsService.Performance>> ranking(
            @RequestParam(required = false) String month, @RequestParam(defaultValue = "") String province,
            @RequestParam(defaultValue = "") String city) {
        return ApiResponse.success(operations.ranking(month, province, city));
    }

    @GetMapping("/renewal-trends")
    public ApiResponse<ResellerOperationsService.Trends> trends(@RequestParam String month,
            @RequestParam(defaultValue = "") String province, @RequestParam(defaultValue = "") String city) {
        return ApiResponse.success(operations.trends(month,province,city,null,false));
    }

    @GetMapping("/renewal-alerts")
    public ApiResponse<ResellerOperationsService.Alerts> renewalAlerts(
            @RequestParam(defaultValue = "") String province, @RequestParam(defaultValue = "") String city,
            @RequestParam(required = false) UUID agent, @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "ALL") ResellerOperationsService.Risk risk,
            @RequestParam(defaultValue = "1") int page) {
        return ApiResponse.success(operations.alerts(province, city, agent, q, risk, page));
    }

    @GetMapping("/territory-reviews")
    public ApiResponse<ResellerTerritoryReviewService.ReviewPage> territoryReviews(@RequestParam(defaultValue = "1") int page) {
        return ApiResponse.success(territoryReviews.pending(page));
    }

    @PutMapping("/territory-reviews/{territoryId}")
    public ApiResponse<ResellerTerritoryAssignment> resolveTerritoryReview(
            @PathVariable UUID territoryId, @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody ResellerTerritoryReviewService.ResolveRequest request) {
        return ApiResponse.success(territoryReviews.resolve(territoryId, UUID.fromString(jwt.getSubject()), request));
    }

    @GetMapping("/{resellerId}/territory")
    public ApiResponse<ResellerTerritory> territory(@PathVariable UUID resellerId) {
        return ApiResponse.success(revenue.territory(resellerId));
    }

    @GetMapping("/{resellerId}/territories")
    public ApiResponse<List<TerritoryArchiveRow>> territories(@PathVariable UUID resellerId) {
        return ApiResponse.success(revenue.territories(resellerId));
    }

    @GetMapping("/city-affiliation-preview")
    public ApiResponse<ProvinceAffiliationPreview> previewCityAffiliation(@RequestParam String province,
                                                                         @RequestParam String city,
                                                                         @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate effectiveFrom) {
        return ApiResponse.success(revenue.previewCityAffiliation(province, city, effectiveFrom));
    }

    @GetMapping("/{resellerId}/city-affiliations")
    public ApiResponse<List<CityAffiliation>> cityAffiliations(@PathVariable UUID resellerId) {
        return ApiResponse.success(revenue.cityAffiliations(resellerId));
    }

    @PostMapping("/{resellerId}/territories")
    public ApiResponse<ResellerTerritoryAssignment> addTerritory(@PathVariable UUID resellerId,
                                                                 @AuthenticationPrincipal Jwt jwt,
                                                                 @Valid @RequestBody CreateTerritoryAssignmentRequest request) {
        return ApiResponse.success(revenue.addTerritory(resellerId, UUID.fromString(jwt.getSubject()), request));
    }

    @PutMapping("/{resellerId}/territories/{territoryId}/end")
    public ApiResponse<Void> endTerritory(@PathVariable UUID resellerId, @PathVariable UUID territoryId,
                                          @AuthenticationPrincipal Jwt jwt,
                                          @Valid @RequestBody EndTerritoryAssignmentRequest request) {
        revenue.endTerritory(resellerId, territoryId, UUID.fromString(jwt.getSubject()), request);
        return ApiResponse.success(null);
    }

    @PutMapping("/{resellerId}/territory")
    public ApiResponse<ResellerTerritory> setTerritory(@PathVariable UUID resellerId, @AuthenticationPrincipal Jwt jwt,
                                                      @Valid @RequestBody ResellerTerritory request) {
        return ApiResponse.success(revenue.setTerritory(resellerId, UUID.fromString(jwt.getSubject()), request));
    }

    @GetMapping("/{resellerId}/settlements")
    public ApiResponse<SettlementPeriod> settlement(@PathVariable UUID resellerId,
                                                    @RequestParam(required = false) String month) {
        return ApiResponse.success(revenue.settlementPeriod(resellerId, month));
    }

    @PostMapping("/{resellerId}/settlements")
    public ApiResponse<SettlementPeriod> recordSettlement() {
        throw new com.decoration.shared.api.BusinessApiException(org.springframework.http.HttpStatus.GONE,
                "SETTLEMENT_BILL_REQUIRED", "请在已通过双人确认的月结账单登记银行回单");
    }

    @GetMapping
    public ApiResponse<List<ResellerPartner>> list() { return ApiResponse.success(service.list()); }

    @GetMapping("/companies")
    public ApiResponse<List<AdminAssignableCompany>> listAssignableCompanies() {
        return ApiResponse.success(service.listAssignableCompanies());
    }

    @GetMapping("/{resellerId}/promotion")
    public ApiResponse<Promotion> promotion(@PathVariable UUID resellerId) {
        return ApiResponse.success(service.promotion(resellerId));
    }

    @PutMapping("/{resellerId}/companies/{companyId}/custody")
    public ApiResponse<Void> grantCustody(@PathVariable UUID resellerId, @PathVariable UUID companyId,
            @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Custody grant) {
        service.grantCustody(resellerId,companyId,UUID.fromString(jwt.getSubject()),grant);
        return ApiResponse.success(null);
    }

    @GetMapping("/service-assignments")
    public ApiResponse<List<ServiceAssignment>> assignments() {
        return ApiResponse.success(service.assignments());
    }

    @GetMapping("/companies/{companyId}/handovers")
    public ApiResponse<List<Handover>> handovers(@PathVariable UUID companyId) {
        return ApiResponse.success(service.handovers(companyId));
    }

    public record Change(Integer revision, @jakarta.validation.constraints.Size(max=300) String reason) {}

    @GetMapping("/{resellerId}/companies")
    public ApiResponse<List<AdminAssignableCompany>> listAssignedCompanies(@PathVariable UUID resellerId) {
        return ApiResponse.success(service.listAssignedCompanies(resellerId));
    }

    @PostMapping
    public ApiResponse<ResellerPartner> create(@AuthenticationPrincipal Jwt jwt,
                                               @Valid @RequestBody CreateResellerRequest request) {
        return ApiResponse.success(service.create(UUID.fromString(jwt.getSubject()), request));
    }

    @PostMapping("/{resellerId}/password")
    public ApiResponse<Void> resetPassword(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID resellerId,
                                           @Valid @RequestBody ResetResellerPasswordRequest request) {
        service.resetPassword(UUID.fromString(jwt.getSubject()), resellerId, request);
        return ApiResponse.success(null);
    }

    @PutMapping("/{resellerId}/companies/{companyId}")
    public ApiResponse<ResellerCompany> assign(@PathVariable UUID resellerId, @PathVariable UUID companyId,
                                               @RequestParam(required = false) ResellerLevel expectedLevel,
                                               @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody(required=false) Change change) {
        return ApiResponse.success(service.assign(resellerId, companyId, expectedLevel, UUID.fromString(jwt.getSubject()),
                change == null ? null : change.revision(), change == null ? null : change.reason()));
    }

    @DeleteMapping("/{resellerId}/companies/{companyId}")
    public ApiResponse<Void> unassign(@PathVariable UUID resellerId, @PathVariable UUID companyId,
                                      @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody(required=false) Change change) {
        service.unassign(resellerId, companyId, UUID.fromString(jwt.getSubject()),
                change == null ? null : change.revision(), change == null ? null : change.reason());
        return ApiResponse.success(null);
    }
}
