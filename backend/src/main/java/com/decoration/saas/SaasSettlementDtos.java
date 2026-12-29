package com.decoration.saas;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class SaasSettlementDtos {
    private SaasSettlementDtos() { }

    public record PayoutAccount(@NotBlank @Size(max = 120) String accountHolder,
                                @NotBlank @Size(max = 120) String bankName,
                                @NotNull @Pattern(regexp = "[0-9]{4}") String accountLastFour,
                                @NotBlank @Size(max = 120) String contractReference) { }

    public record ReviewRequest(@Positive int revision) { }

    public record AccountChange(@NotNull @jakarta.validation.Valid PayoutAccount account,
                                @NotBlank @Size(max = 500) String reason) {}
    public record CorrectPayment(@Positive int revision, @NotBlank @Size(max = 120) String reference,
                                 @Positive long previousCents, @Positive @Max(999_999_999_999L) long proposedCents,
                                 @NotBlank @Size(max = 500) String reason) {}
    public record DecideChange(@NotNull UUID id, @NotNull Decision decision, @NotBlank @Size(max = 500) String reply) {}
    public record Change(UUID id, String month, String kind, String reason, Instant requestedAt,
                         PayoutAccount previousAccount, PayoutAccount proposedAccount, String reference,
                         Long previousCents, Long proposedCents, Integer revision, Decision decision, String reply,
                         Instant decidedAt, UUID requestedBy) {}
    public record ChangeTask(UUID resellerId, String name, String code, String month, String kind) {}
    public record AccountStatus(String tail, boolean canApply, String pendingKind, String proposedTail,
                                Decision decision, String reply) {}

    public record PaymentRequest(@Positive int revision,
                                 @Positive @Max(999_999_999_999L) long amountCents,
                                 @NotNull LocalDate paidOn,
                                 @NotBlank @Size(max = 120) String reference,
                                 @NotBlank @Size(max = 120) String bankReceiptReference,
                                 boolean confirmReducedBalance) { }

    public enum Status { FINANCE_REVIEW, MANAGER_REVIEW, APPROVED, PARTIALLY_PAID, PAID, VOID }

    public record Payment(long amountCents, LocalDate paidOn, String reference, String bankReceiptReference,
                          String receiptFileName, Instant receiptUploadedAt) { }

    public record Bill(UUID id, int revision, Status status, long accruedCents, long payableCents, long paidCents,
                       LocalDate approvedOn, PayoutAccount account, List<Payment> payments) { }

    public record SubmitDispute(@Positive int revision, @NotBlank @Size(max = 500) String reason,
                                @Size(max = 300) String evidenceNote) { }
    public enum Decision { ACCEPTED, REJECTED }
    public record ResolveDispute(@NotNull UUID id, @Positive int revision, @NotNull Decision decision,
                                 @NotBlank @Size(max = 500) String reply) { }
    public record Dispute(UUID id, int revision, String reason, String evidenceNote, Instant submittedAt,
                          Decision decision, String reply, Instant resolvedAt) { }
    public record DisputeTask(UUID resellerId, String name, String code, String month) { }

    public record Workspace(LocalDate opensOn, LocalDate startsOn, LocalDate endsOn, LocalDate plannedPayOn,
                            long accruedCents, long availableCents, String blocker, PayoutAccount account, Bill bill,
                            boolean canGenerate, boolean canRefresh, boolean canFinanceReview,
                            boolean canManagerReview, boolean canRecordPayment, boolean canVoid, boolean canEditAccount,
                            List<Dispute> disputes, boolean canResolveDispute, List<Change> changes,
                            boolean canDecideChange, boolean canCorrectPayment) { }

    public record ApplyWithdrawal(@NotBlank String month, @Positive long amountCents) { }
    public record RejectWithdrawal(@NotBlank @Size(max = 200) String reason) { }
    public record Withdrawal(UUID id, String month, long amountCents, long paidCents, String status,
                             Instant requestedAt, String rejectionReason) { }
    public record Wallet(long earnedCents, long paidCents, long balanceCents, long availableCents,
                         String month, List<Withdrawal> recent, AccountStatus payout) { }
    public record WithdrawalTask(UUID resellerId, String name, String code, Withdrawal request, boolean canReject) { }

    public record PortalTransfer(UUID receiptId, LocalDate paidOn, long amountCents, boolean available) { }
    public record PortalBill(LocalDate startsOn, LocalDate endsOn, LocalDate plannedPayOn,
                             Status status, Long accruedCents, Long payableCents, Long paidCents,
                             Integer revision, List<Dispute> disputes, List<PortalTransfer> transfers) { }

    public record ReconciliationRow(UUID resellerId, String resellerName, String resellerCode,
                                    long shareCents, long payableCents, long paidCents,
                                    long outstandingCents, Status status, List<Payment> payments) { }

    public record RegionIncome(String province, String city, long receivedCents, long previousCents) { }
    public record Finance(long subscriptionCents, long personalCents, long companyCents,
                          long provinceCents, long cityCents, long headquartersCents, long unallocatedCents,
                          long withdrawalCount, long pendingCount, long pendingCents, List<RegionIncome> regions) { }

    public record FinanceTrend(LocalDate day, long receivedCents, long refundedCents,
                               long netReceivedCents, long provinceCents, long cityCents,
                               long headquartersCents, long unallocatedCents) { }

    public record FinanceAlert(String code, String severity, String title, String detail,
                               long count, long amountCents) { }

    public record FinanceOverview(LocalDate startsOn, LocalDate endsOn,
                                  long receivedCents, long refundedCents, long netReceivedCents,
                                  long subscriptionCents, long personalCents, long companyCents,
                                  long provinceCents, long cityCents, long headquartersCents,
                                  long unallocatedCents, long unallocatedCount,
                                  long settledPayoutCents, long pendingWithdrawalCount, long pendingWithdrawalCents,
                                  long openBillCount, long outstandingBillCents,
                                  long pendingSubscriptionCount, long pendingOnlineSubscriptionCount,
                                  long missingReceiptCount, List<FinanceTrend> trends,
                                  List<FinanceAlert> alerts) { }

    public record Reconciliation(LocalDate startsOn, LocalDate endsOn, long receivedCents,
                                 long refundedCents, long netReceivedCents, long shareCents,
                                 long payableCents, long paidCents, long outstandingCents,
                                 List<ReconciliationRow> resellers, Finance finance, List<DisputeTask> pendingDisputes,
                                 List<ChangeTask> pendingChanges) { }

    public enum RunStatus { RUNNING, COMPLETE, PARTIAL_FAILURE, BLOCKED }
    public enum RunItemStatus { GENERATED, EXISTING, VOID, EMPTY, MISSING_ACCOUNT, BLOCKED, FAILED, INACTIVE }
    public record SettlementRunItem(UUID resellerId, String resellerName, String resellerCode,
                                    RunItemStatus status, String reason, UUID billId,
                                    Instant startedAt, Instant finishedAt) { }
    public record SettlementRun(UUID id, String month, RunStatus status, int totalResellers,
                                int generatedCount, int skippedCount, int failedCount,
                                boolean automatic, UUID actorId, String message, Instant startedAt, Instant finishedAt,
                                List<SettlementRunItem> items) { }

}
