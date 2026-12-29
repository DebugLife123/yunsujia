package com.decoration.saas;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class SaasRevenueDtos {
    private SaasRevenueDtos() { }

    public record RegisteredRegion(@NotBlank @Size(max = 40) String province,
                                   @NotBlank @Size(max = 60) String city) { }

    public record ResellerTerritory(@Size(max = 40) String province,
                                    @Size(max = 60) String city,
                                    boolean receivesProvinceShare) { }

    public record ResellerTerritoryAssignment(UUID id, String province, String city,
                                              boolean receivesProvinceShare, LocalDate effectiveFrom,
                                              LocalDate effectiveUntil, boolean regionConfirmed) { }

    public record TerritoryArchiveRow(UUID id, String province, String city, boolean receivesProvinceShare,
                                      LocalDate effectiveFrom, LocalDate effectiveUntil, boolean regionConfirmed,
                                      String provinceCode, String cityCode, UUID contractId) { }

    public record ProvinceAffiliationConfirmation(UUID territoryId) { }

    public record ProvincePartner(UUID resellerId, String code, String name) { }

    public record ProvinceAffiliationPreview(String province, String city, LocalDate effectiveFrom,
                                             UUID provinceTerritoryId, ProvincePartner provincePartner) { }

    public record CityAffiliationPeriod(LocalDate effectiveFrom, LocalDate effectiveUntil,
                                        ProvincePartner provincePartner) { }

    public record CityAffiliation(UUID cityTerritoryId, Instant recordedAt, ProvincePartner provinceAtRegistration,
                                  List<CityAffiliationPeriod> periods) { }

    public record CreateTerritoryAssignmentRequest(@NotBlank @Size(max = 40) String province,
                                                   @Size(max = 60) String city,
                                                   boolean receivesProvinceShare,
                                                   @NotNull LocalDate effectiveFrom,
                                                   ProvinceAffiliationConfirmation provinceConfirmation) { }

    public record EndTerritoryAssignmentRequest(@NotNull LocalDate effectiveUntil) { }

    public record RecordReceiptRequest(@Positive @Max(999_999_999_999L) long amountCents,
                                       @NotNull LocalDate receivedOn,
                                       @NotBlank @Size(max = 120) String reference) { }

    public record RecordRefundRequest(@NotNull LocalDate refundOn,
                                      @NotBlank @Size(max = 120) String reference) { }

    public record Receipt(long amountCents, LocalDate receivedOn, String reference,
                          LocalDate refundOn, String refundReference,
                          Long provinceShareCents, Long cityShareCents, Long headquartersShareCents) { }

    public record OrderRevenue(RegisteredRegion registeredRegion, Receipt receipt, String allocationBlocker,
                               LocalDate orderedOn, boolean attributionLocked, boolean canVerifyRegisteredRegion) { }

    public enum IncomeSource { ALL, PLAN, PERSONAL, COMPANY }
    public enum StatementType { ENTRIES, SETTLEMENT }

    public record RevenueEntry(String orderNo, LocalDate entryOn, String kind, String province, String city,
                               long amountCents, int provinceRate, int cityRate, long shareCents,
                               IncomeSource source, int policyVersion, String settlementMonth,
                               SaasSettlementDtos.Status billStatus, boolean disputed) { }

    public record RevenueMonth(String month, long receiptCount, long refundedCents, long netReceivedCents,
                               long shareCents, long settledCents, long pendingCents) { }

    public enum PolicyStatus { DRAFT, ACTIVE, ARCHIVED }
    public enum DecisionStatus { PENDING_CONFIRMATION, CONFIRMED }

    public record RevenuePolicy(UUID id, int version, PolicyStatus status, int provinceOnlyRate,
                                int provinceWithCityRate, int cityRate, DecisionStatus decisionStatus,
                                String decisionNote, Instant createdAt, Instant updatedAt, Instant activatedAt) { }

    public record RevenuePolicyWorkspace(RevenuePolicy active, RevenuePolicy draft, List<RevenuePolicy> history) { }

    public record SaveRevenuePolicyRequest(@NotNull @Min(0) @Max(100) Integer provinceOnlyRate,
                                           @NotNull @Min(0) @Max(100) Integer provinceWithCityRate,
                                           @NotNull @Min(0) @Max(100) Integer cityRate,
                                           @NotNull DecisionStatus decisionStatus,
                                           @Size(max = 500) String decisionNote,
                                           Instant expectedUpdatedAt) { }

    public record PublishRevenuePolicyRequest(@NotNull Instant expectedUpdatedAt) { }

    public record SettlementPayment(long amountCents, LocalDate paidOn, String reference) { }

    public record SettlementPeriod(long shareCents, long settledCents, long pendingCents,
                                   List<SettlementPayment> payments) { }

    public record ProvinceRank(String province, long netReceivedCents) { }

    public record RevenueOverview(List<RevenueMonth> months, List<ProvinceRank> topProvinces) { }

    public record RevenuePage(List<RevenueEntry> entries, boolean hasNext) { }
}
