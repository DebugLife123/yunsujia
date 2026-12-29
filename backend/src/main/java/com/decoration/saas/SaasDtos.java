package com.decoration.saas;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Max;
import java.time.Instant;
import java.util.UUID;
import java.util.List;

public final class SaasDtos {
    private SaasDtos() { }

    public enum SubscriptionStatus { TRIALING, ACTIVE, PAST_DUE, GRACE_PERIOD, EXPIRED, CANCELLED }

    public record Subscription(
            UUID id,
            UUID companyId,
            String planCode,
            String planName,
            long monthlyPriceCents,
            SubscriptionStatus status,
            Instant startedAt,
            Instant expiresAt,
            Instant trialEndsAt,
            int generationQuota,
            long storageLimitBytes,
            int materialLimit,
            int caseLimit,
            long materialCount,
            long caseCount,
            long generationUsed,
            int version,
            Instant updatedAt) { }

    public record UsageEntry(UUID id, String usageType, long units, UUID referenceId, Instant createdAt) { }

    public record UsageSummary(UUID subscriptionId, long generationUsed, int generationQuota,
                               long generationRemaining, List<UsageEntry> entries) { }

    public record Plan(String code, String name, int trialDays, int generationQuota, long storageLimitBytes,
                       int materialLimit, int caseLimit, long monthlyPriceCents, boolean active) { }

    public record UpdatePlanRequest(@NotBlank @Size(max = 80) String name,
                                    @Min(0) @Max(3650) int trialDays, @Min(0) int generationQuota, @Min(0) long storageLimitBytes,
                                    @Min(0) int materialLimit, @Min(0) int caseLimit, @Min(0) @Max(100000000) long monthlyPriceCents,
                                    boolean active) { }

    public record CreateOrderRequest(@NotBlank @Size(max = 32) String planCode) { }

    public record ReviewOrderRequest(@NotNull Boolean approved, @NotBlank @Size(max = 500) String note) { }

    public record ResellerRenewalRequest(@NotBlank @Size(max = 32) String planCode,
                                         @NotBlank @Size(max = 500) String companyConfirmation) { }

    public record RenewalPlan(String code, String name, Instant expiresAt, boolean eligible) { }

    public record PendingSubscriptionRequest(String orderNo, String planName, Instant createdAt) { }

    public record ResellerRenewals(RenewalPlan currentPlan, PendingSubscriptionRequest pending,
                                   List<SubscriptionOrder> orders) { }

    public enum OrderStatus { PENDING, PAID, CANCELLED, ACTIVATED, REJECTED }

    public record SubscriptionOrder(UUID id, String orderNo, String planCode, String planName,
                                    long amountCents, OrderStatus status, String paymentChannel,
                                    Instant createdAt, Instant paidAt, Instant reviewedAt, String reviewNote,
                                    String resellerName, Instant checkoutExpiresAt) { }

    public record AdminSubscriptionOrder(UUID id, String orderNo, UUID companyId, String companyName,
                                         String planCode, String planName, long amountCents, OrderStatus status,
                                         String paymentChannel, Instant createdAt, Instant paidAt, Instant reviewedAt,
                                         String reviewNote, boolean confirmable, String resellerName, String resellerCode,
                                         String companyConfirmation) { }

    public record AdminSubscriptionOrderDetail(AdminSubscriptionOrder order, Subscription subscription,
                                               List<AdminSubscriptionOrder> companyOrders) { }
}
