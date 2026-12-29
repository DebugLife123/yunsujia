package com.decoration.saas;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class ResellerDtos {
    private ResellerDtos() { }

    public record ResellerPartner(UUID id, String code, String name, String contactName,
                                  String contactInfo, String status, String loginEmail, long companyCount,
                                  Instant createdAt, Instant updatedAt, ResellerLevel level) { }

    public record ResellerCompany(UUID companyId, String companyName, UUID resellerId,
                                  String resellerCode, String resellerName, String status,
                                  Instant assignedAt, Instant updatedAt, ResellerLevel level) { }

    public record AdminAssignableCompany(UUID companyId, String companyName) { }

    public record ServiceAssignment(UUID companyId, String companyName, String province, String city,
                                    UUID ownerId, String ownerName, UUID candidateId, String candidateName,
                                    int revision, String status, String promoterName, String promotionCode,
                                    UUID provinceId, String provinceName, LocalDate custodyUntil, boolean requested) { }

    public record Custody(@NotNull Integer revision, @NotNull LocalDate until,
                          @NotBlank @Size(max=250) String reason) { }
    public record RequestHandover(@NotNull Integer revision) { }

    public record Handover(int revision, String previousName, String nextName, String reason,
                           UUID actorId, String actorName, Instant changedAt) { }

    public record CitySummary(String province, String city, String resellerName, LocalDate effectiveUntil,
                              long companies, long assigned, long subscribed, long newCompanies) { }

    public enum ResellerLevel { PROVINCE, PROVINCE_WITH_CITY, CITY, PENDING, UNASSIGNED }

    public enum TerritoryLevel { PROVINCE, CITY }

    public record InitialTerritory(@NotNull TerritoryLevel level,
                                   @NotBlank @Size(max = 40) String province,
                                   @Size(max = 60) String city,
                                   @NotNull LocalDate effectiveFrom,
                                   SaasRevenueDtos.ProvinceAffiliationConfirmation provinceConfirmation) { }

    public record CreateResellerRequest(
            @NotBlank @Size(max = 64) String code,
            @NotBlank @Size(max = 160) String name,
            @Size(max = 120) String contactName,
            @Size(max = 200) String contactInfo,
            @NotBlank @Email @Size(max = 320) String loginEmail,
            @NotBlank @Size(min = 8, max = 128) String initialPassword,
            @NotNull @Valid InitialTerritory territory) { }

    public record ResetResellerPasswordRequest(
            @NotBlank @Size(min = 8, max = 72) String temporaryPassword) { }

    public record Promotion(String code, boolean enabled, long registeredCompanies, long monthlyRegistrations,
                            long certifiedCompanies, long subscribedCompanies, long paidCompanies,
                            long monthlyFirstPayments, long receiptsCents, long monthlyEarningsCents,
                            long totalEarningsCents) { }

    public record LeadTasks(int fresh, int due, int unassigned) { }

    public record ResellerDashboard(ResellerPartner reseller, long companyCount,
                                    long activeSubscriptionCount, long expiredSubscriptionCount,
                                    List<ResellerDashboardCompany> companies, List<CitySummary> cities, Promotion promotion, LeadTasks leadTasks) { }

    public record ResellerDashboardCompany(UUID companyId, String companyName, String accountEmail,
                                           String certificationStatus, String planName,
                                           String subscriptionStatus, Instant expiresAt,
                                           long materialCount, int materialLimit, long caseCount,
                                           int caseLimit, long generationUsed, int generationQuota,
                                           Instant assignedAt, FollowUpSummary followUp,
                                           PendingSubscriptionReview pendingSubscriptionReview,
                                           LocalDate custodyUntil, boolean requested, String successor, int revision) { }

    public enum PendingSubscriptionReview { RENEWAL, SUBSCRIPTION }

    public enum FollowUpStatus { TO_CONTACT, CONTACTED, AWAITING_CONFIRMATION }

    public record SaveFollowUpRequest(@NotNull FollowUpStatus status,
                                      @NotBlank @Size(max = 2000) String note,
                                      LocalDate nextContactOn) { }

    public record FollowUpSummary(FollowUpStatus status, LocalDate nextContactOn) { }

    public record FollowUpRecord(UUID id, FollowUpStatus status, String note, LocalDate nextContactOn,
                                 Instant createdAt) { }

    public record FollowUpPage(List<FollowUpRecord> records, UUID nextCursor) { }
}
