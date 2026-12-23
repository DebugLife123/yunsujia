package com.decoration.business;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

public final class InquiryDtos {
    private InquiryDtos() { }

    public enum InquiryStatus { NEW, CONTACTED, QUOTED, CLOSED }

    public record CreateInquiryRequest(
            @NotNull UUID materialId,
            @NotBlank @Size(max = 120) String contactName,
            @NotBlank @Size(max = 160) String contactInfo,
            @NotBlank @Size(max = 2000) String message) { }

    public record CreateStyleTemplateInquiryRequest(
            @NotBlank @Size(max = 120) String contactName,
            @NotBlank @Size(max = 160) String contactInfo,
            @NotBlank @Size(max = 2000) String message) { }

    public record CreateProjectInquiryRequest(
            @NotNull UUID companyId,
            @NotNull UUID versionId,
            @NotNull UUID budgetId,
            @NotBlank @Pattern(regexp = "[a-f0-9]{64}") String previewFingerprint,
            @NotBlank @Size(max = 120) String contactName,
            @NotBlank @Size(max = 160) String contactInfo,
            @NotBlank @Size(max = 2000) String message) { }

    public record ProjectInquiryCompany(UUID id, String name, String city) { }

    public record ProjectBudgetSummary(String styleName, BigDecimal totalLow, BigDecimal totalHigh,
                                       String dataQuality, Instant createdAt) { }

    public record ProjectInquirySnapshot(String projectName, String spaceType, String style, BigDecimal area,
                                         int versionNumber, String versionName, String coverImageUrl, ProjectBudgetSummary budget) { }

    public record ProjectInquiryPreview(ProjectInquiryCompany company, ProjectInquirySnapshot snapshot, String fingerprint) { }

    public record ProjectInquiryLink(UUID id, String companyName, InquiryStatus status, Instant createdAt,
                                     SiteVisitStatus siteVisitStatus, LocalDateTime siteVisitAt) { }

    public record UpdateInquiryStatusRequest(@NotNull InquiryStatus status, int version) { }

    public record CreateInquiryReplyRequest(@NotBlank @Size(max = 2000) String content) { }
    public record SendMaterialRequest(@NotNull UUID materialId) { }
    public enum ShowcaseType { CASE, STYLE_TEMPLATE }
    public record SendShowcaseRequest(@NotNull ShowcaseType type, @NotNull UUID subjectId) { }

    public record ProjectQuoteLine(
            @NotBlank @Size(max = 100) String name,
            @NotBlank @Size(max = 500) String scope,
            @NotNull @DecimalMin("0.00") @Digits(integer = 8, fraction = 2) BigDecimal amount) { }

    public record SendProjectQuoteRequest(
            @NotNull @PositiveOrZero Integer previousRevision,
            @NotNull @Size(min = 1, max = 20) List<@NotNull @Valid ProjectQuoteLine> lines,
            @Size(max = 1500) String extras,
            @NotNull @Positive @Max(3650) Integer workDays,
            @NotNull LocalDate validUntil) { }

    public record ProjectQuoteContext(String projectName, int versionNumber, String versionName,
                                      ProjectBudgetSummary budget) { }

    public record ProjectQuote(List<ProjectQuoteLine> lines, BigDecimal total, String extras, int workDays,
                               LocalDate validUntil, ProjectQuoteContext context) { }

    public record ProjectCompanyQuote(UUID companyId, String companyName, UUID inquiryId, int revision,
                                      Instant sentAt, ProjectQuote quote) { }

    public enum SiteVisitAction { REQUEST, PROPOSE, CONFIRM }
    public enum SiteVisitStatus { REQUESTED, PROPOSED, CONFIRMED }

    public record SiteVisitRequest(@NotNull SiteVisitAction action,
                                   @NotNull @Positive Integer quoteRevision,
                                   @NotNull @PositiveOrZero Long previousEventId,
                                   LocalDateTime scheduledAt,
                                   @Size(max = 500) String note) { }

    public record SiteVisit(int quoteRevision, SiteVisitStatus status, LocalDateTime scheduledAt, String note) { }

    public record MarkInquiryReadRequest(@NotNull @Positive Long throughEventId) { }

    public record InquiryUnreadCount(long unreadCount) { }

    public record InquiryEvent(long id, String actorType, String eventType, InquiryStatus status,
                               String content, Instant createdAt, UUID materialId, String materialName,
                               UUID subjectId, String subjectName, Integer quoteRevision, ProjectQuote quote,
                               SiteVisit siteVisit) { }

    public record CompanyInquiry(
            UUID id,
            UUID materialId,
            String materialName,
            String companyName,
            String contactName,
            String contactInfo,
            String message,
            InquiryStatus status,
            int version,
            Instant createdAt,
            Instant updatedAt,
            long consumerReadThrough,
            long companyReadThrough,
            boolean unread,
            List<InquiryEvent> events,
            boolean projectInquiry) { }
}
