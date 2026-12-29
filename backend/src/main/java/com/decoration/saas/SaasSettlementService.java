package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.Instant;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static com.decoration.saas.SaasRevenueService.BUSINESS_ZONE;
import static com.decoration.saas.SaasSettlementDtos.*;
import com.decoration.saas.SaasRevenueDtos.IncomeSource;
import com.decoration.saas.SaasRevenueDtos.StatementType;
import com.decoration.saas.SaasRevenueDtos.RevenueEntry;

@Service
public class SaasSettlementService {
    private static final LocalDate LEDGER_START = LocalDate.of(2000, 1, 1);
    private final JdbcTemplate jdbc;
    private final SaasRevenueService revenue;
    private final AdminAuditLogService audit;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(SaasSettlementService.class);
    private final org.springframework.transaction.support.TransactionTemplate batchTransaction;
    private final Set<String> financeEmails;
    private final Set<String> managerEmails;
    private final SettlementChanges changes;

    public SaasSettlementService(JdbcTemplate jdbc, SaasRevenueService revenue, AdminAuditLogService audit,
                                 org.springframework.transaction.PlatformTransactionManager transactionManager,
                                 @Value("${app.saas.settlement.finance-emails:}") String financeEmails,
                                 @Value("${app.saas.settlement.manager-emails:}") String managerEmails) {
        this.jdbc = jdbc;
        this.changes = new SettlementChanges(jdbc);
        this.batchTransaction = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        this.revenue = revenue;
        this.audit = audit;
        this.financeEmails = emails(financeEmails);
        this.managerEmails = emails(managerEmails);
    }

    // A request reserves the one open settlement slot. Only bank receipts affect the balance.
    private static final String WITHDRAWALS = """
            select w.*, p.name, p.code, b.paid_cents, b.manager_actor, b.finance_actor, b.id as bill_id,
                   exists(select 1 from saas_settlement_disputes d where d.bill_id = b.id and d.decision is null) as disputed
            from saas_reseller_withdrawals w join reseller_partners p on p.id = w.reseller_id
            left join saas_reseller_settlement_bills b on b.reseller_id = w.reseller_id
                and b.period_start = w.period_start and not b.voided
            """;

    // Run coordination is deliberately outside the per-reseller transactions.
    public void generateClosedBills(YearMonth month) {
        executeBatch(month, schedulerFinanceActor(), true);
    }

    public void recoverMonthlyBills(YearMonth month) {
        if (!exists("""
                select coalesce((select case
                    when status='RUNNING' then heartbeat > clock_timestamp()-interval '30 minutes'
                    when status='COMPLETE' then true
                    else (started_at at time zone 'Asia/Shanghai')::date=? end
                    from saas_settlement_runs where period_start=? order by started_at desc,id desc limit 1), false)
                """, today(), month.atDay(1))) generateClosedBills(month);
    }

    public SettlementRun retryMonthlyBills(String raw, UUID actor) {
        requireFinance(actor);
        var month = retryMonth(raw);
        return settlementRun(executeBatch(month, actor, false));
    }

    private YearMonth retryMonth(String raw) {
        var month = settlementMonth(raw);
        var latest = YearMonth.from(today().minusDays(25));
        if (!latest.equals(month)) throw conflict("INVALID_RETRY_MONTH", "仅可批量补出最近已关账账期，其他月份请逐户核对");
        return month;
    }

    public record Estimate(int total, int expected, int skipped, int blocked) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Estimate previewBatch(String raw, UUID actor) {
        requireFinance(actor);
        var period = new Period(retryMonth(raw));
        var ids = jdbc.queryForList("select id from reseller_partners where status='ACTIVE'", UUID.class);
        int expected = 0, blocked = 0;
        for (var id : ids) {
            if (bill(id, period) != null) continue;
            var info = amounts(id, period);
            if (info.available() == 0 && pending(id) == null) continue;
            if (generationBlocker(id, period, account(id), info) == null) expected++;
            else blocked++;
        }
        return new Estimate(ids.size(), expected, ids.size() - expected - blocked, blocked);
    }

    private UUID executeBatch(YearMonth month, UUID actor, boolean automatic) {
        var start = month.atDay(1);
        if (month.atDay(26).isAfter(today())) throw conflict("PERIOD_OPEN", "此账期尚未关账");
        var run = UUID.randomUUID();
        jdbc.update("""
                update saas_settlement_runs set status='PARTIAL_FAILURE',finished_at=clock_timestamp(),
                    message='执行中断，未完成的代理需重新核对'
                where period_start=? and status='RUNNING' and heartbeat <= clock_timestamp()-interval '30 minutes'
                """, start);
        int claimed = jdbc.update("""
                insert into saas_settlement_runs(id,period_start,automatic,actor_id,status,message)
                values(?,?,?,?,'RUNNING','正在核对代理账单') on conflict do nothing
                """, run, start, automatic, actor);
        if (claimed == 0 && automatic) return null; // A concurrent worker already owns this period.
        if (claimed == 0) throw conflict("BATCH_RUNNING", "该账期正在出账，请稍后刷新");
        try {
            if (actor == null) {
                jdbc.update("""
                        update saas_settlement_runs set status='BLOCKED',finished_at=clock_timestamp(),
                            message='未配置有效财务管理员，请核对财务和经理名单' where id=?
                        """, run);
                return run;
            }
            var ids = jdbc.queryForList("select id from reseller_partners where status='ACTIVE' order by id", UUID.class);
            jdbc.update("update saas_settlement_runs set total_resellers=? where id=?", ids.size(), run);
            if (!automatic) audit.record(actor, "SAAS_SETTLEMENT_BATCH_RETRY", "SETTLEMENT_RUN", run, month + " 核对并补出缺失账单");
            for (UUID id : ids) {
                var started = Instant.now();
                try {
                    batchTransaction.executeWithoutResult(tx -> {
                        var outcome = generateMissing(id, actor, new Period(month), automatic);
                        recordOutcome(run, id, started, outcome);
                    });
                } catch (RuntimeException failure) {
                    log.error("代理 {} 的 {} 出账失败，批次 {}", id, month, run, failure);
                    batchTransaction.executeWithoutResult(tx -> recordOutcome(run, id, started,
                            new Outcome(RunItemStatus.FAILED, "执行失败，请联系管理员检查日志后重试", null)));
                }
            }
            jdbc.update("""
                    update saas_settlement_runs set finished_at=clock_timestamp(),
                      status=case when failed_count>0 then 'PARTIAL_FAILURE' else 'COMPLETE' end,
                      message=case when failed_count>0 then '存在未出账代理，请核对原因后重试' else '本次检查完成' end
                    where id=? and status='RUNNING'
                    """, run);
            return run;
        } catch (RuntimeException failure) {
            jdbc.update("""
                    update saas_settlement_runs set status='PARTIAL_FAILURE',finished_at=clock_timestamp(),
                       message='批次中断，请核对已完成明细并补出缺失账单' where id=? and status='RUNNING'
                    """,run);
            throw failure;
        }
    }

    private record Outcome(RunItemStatus status, String reason, UUID bill) {}

    private Outcome generateMissing(UUID id, UUID actor, Period period, boolean automatic) {
        if (!"ACTIVE".equals(jdbc.queryForObject("select status from reseller_partners where id=? for no key update", String.class, id)))
            return new Outcome(RunItemStatus.INACTIVE, "代理已暂停", null);
        var prior = bill(id,period);
        if (prior != null) return prior.voided()
                ? new Outcome(RunItemStatus.VOID, "已作废，需人工确认是否重开", prior.id())
                : new Outcome(RunItemStatus.EXISTING, "本期已出账", prior.id());
        var info = amounts(id,period);
        if (info.available()==0 && pending(id)==null)
            return new Outcome(RunItemStatus.EMPTY, "无可付余额", null);
        var account = account(id);
        var blocker = generationBlocker(id,period,account,info);
        if (blocker != null) return new Outcome(account == null ? RunItemStatus.MISSING_ACCOUNT : RunItemStatus.BLOCKED, blocker, null);
        requireFinance(actor);
        var billId = saveGeneratedBill(id, actor, period, automatic, null, info, account);
        return new Outcome(RunItemStatus.GENERATED, "已生成，待财务复核", billId);
    }

    private void recordOutcome(UUID run, UUID id, Instant started, Outcome result) {
        // Keep progress and the bill in the same transaction, including during worker recovery.
        int generated = result.status() == RunItemStatus.GENERATED ? 1 : 0;
        int failed = switch (result.status()) {
            case FAILED, MISSING_ACCOUNT, BLOCKED -> 1;
            default -> 0;
        };
        if (jdbc.update("""
                update saas_settlement_runs set heartbeat=clock_timestamp(), generated_count=generated_count+?,
                    failed_count=failed_count+?, skipped_count=skipped_count+?
                where id=? and status='RUNNING'
                """, generated, failed, 1-generated-failed, run) == 0)
            throw conflict("BATCH_STOPPED", "批次已中止");
        jdbc.update("""
                insert into saas_settlement_run_items(run_id,reseller_id,status,reason,bill_id,started_at)
                values(?,?,?,?,?,?)
                """,run,id,result.status().name(),result.reason(),result.bill(),java.sql.Timestamp.from(started));
    }

    private static SettlementRun readRun(ResultSet rs, List<SettlementRunItem> items) throws SQLException {
        var end = rs.getTimestamp("finished_at");
        return new SettlementRun(rs.getObject("id", UUID.class), YearMonth.from(rs.getObject("period_start",LocalDate.class)).toString(),
                RunStatus.valueOf(rs.getString("status")), rs.getInt("total_resellers"),rs.getInt("generated_count"),
                rs.getInt("skipped_count"),rs.getInt("failed_count"),rs.getBoolean("automatic"),rs.getObject("actor_id", UUID.class),
                rs.getString("message"),rs.getTimestamp("started_at").toInstant(),end == null ? null : end.toInstant(),items);
    }

    public List<SettlementRun> settlementRuns(String month) {
        return jdbc.query("""
                select * from saas_settlement_runs where period_start=? order by started_at desc,id desc limit 50
                """,(rs,n)->readRun(rs,List.of()),settlementMonth(month).atDay(1));
    }

    public SettlementRun settlementRun(UUID id) {
        var items = jdbc.query("""
                select i.*,p.name,p.code from saas_settlement_run_items i join reseller_partners p on p.id=i.reseller_id
                where i.run_id=? order by (i.status in ('MISSING_ACCOUNT','FAILED','BLOCKED')) desc,p.name,p.code
                """,(rs,n)->new SettlementRunItem(rs.getObject("reseller_id",UUID.class),rs.getString("name"),rs.getString("code"),
                    RunItemStatus.valueOf(rs.getString("status")),rs.getString("reason"),rs.getObject("bill_id",UUID.class),
                    rs.getTimestamp("started_at").toInstant(),rs.getTimestamp("finished_at").toInstant()),id);
        return jdbc.query("select * from saas_settlement_runs where id=?",(rs,n)->readRun(rs,items),id)
                .stream().findFirst().orElseThrow(()->error(HttpStatus.NOT_FOUND,"RUN_NOT_FOUND","月结执行记录不存在"));
    }

    public record Staffing(boolean financeReady, boolean managerReady, boolean overlappingRoles) {}

    Staffing staffing() {
        var admins = jdbc.queryForList("""
                select lower(trim(email)) from auth_users
                where role='PLATFORM_ADMIN' and account_status='ACTIVE' and email is not null
                """, String.class);
        return new Staffing(admins.stream().anyMatch(e -> financeEmails.contains(e) && !managerEmails.contains(e)),
                admins.stream().anyMatch(e -> managerEmails.contains(e) && !financeEmails.contains(e)),
                financeEmails.stream().anyMatch(managerEmails::contains));
    }

    private UUID schedulerFinanceActor() {
        if (financeEmails.isEmpty()) return null;
        return jdbc.query("""
                select id, lower(trim(email)) as email from auth_users
                where role = 'PLATFORM_ADMIN' and account_status = 'ACTIVE' order by id
                """, (rs, row) -> new Object[] { rs.getObject("id", UUID.class), rs.getString("email") })
                .stream().filter(row -> financeEmails.contains((String) row[1]) && !managerEmails.contains((String) row[1])).map(row -> (UUID) row[0]).findFirst().orElse(null);
    }

    private static Withdrawal withdrawal(ResultSet rs) throws SQLException {
        var amount = rs.getLong("amount_cents");
        var reason = rs.getString("rejection_reason");
        boolean closed = rs.getTimestamp("closed_at") != null;
        long paid = closed ? (reason == null ? amount : 0) : rs.getLong("paid_cents") - rs.getLong("paid_before_cents");
        String status = reason != null ? "REJECTED" : closed ? "PAID" : rs.getBoolean("disputed") ? "DISPUTED" : paid > 0 ? "PARTIALLY_PAID"
                : rs.getObject("manager_actor") != null ? "APPROVED"
                : rs.getObject("finance_actor") != null ? "MANAGER_REVIEW"
                : rs.getObject("bill_id") != null ? "FINANCE_REVIEW" : "PENDING";
        return new Withdrawal(rs.getObject("id", UUID.class), YearMonth.from(rs.getObject("period_start", LocalDate.class)).toString(),
                amount, paid, status, rs.getTimestamp("requested_at").toInstant(), reason);
    }

    public record ReportWithdrawal(UUID resellerId, String name, String code, Withdrawal request) {}

    public List<ReportWithdrawal> monthlyWithdrawals(String month, UUID owner) {
        var period = SaasRevenueService.period(month);
        return jdbc.query(WITHDRAWALS + """
                where w.period_start=? and (cast(? as uuid) is null or w.reseller_id=?)
                order by w.requested_at desc, w.id
                """, (rs,row) -> new ReportWithdrawal(rs.getObject("reseller_id",UUID.class),rs.getString("name"),
                rs.getString("code"), withdrawal(rs)), period.atDay(1), owner, owner);
    }

    public List<WithdrawalTask> pendingTasks(UUID actor) {
        boolean finance = access(actor).finance();
        return jdbc.query(WITHDRAWALS + "where w.closed_at is null order by w.requested_at",
                (rs, row) -> new WithdrawalTask(rs.getObject("reseller_id", UUID.class), rs.getString("name"),
                        rs.getString("code"), withdrawal(rs), finance && rs.getObject("bill_id") == null));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Wallet wallet(UUID user) {
        return partnerWallet(revenue.activeResellerId(user));
    }

    Wallet partnerWallet(UUID reseller) {
        var date = today();
        var latest = YearMonth.from(date).minusMonths(date.getDayOfMonth() < 26 ? 1 : 0);
        var month = jdbc.query("""
                select period_start from saas_reseller_settlement_bills
                where reseller_id = ? and not voided and paid_cents < payable_cents
                """, (rs, row) -> YearMonth.from(rs.getObject(1, LocalDate.class)), reseller).stream().findFirst().orElse(latest);
        var period = new Period(month);
        var recent = jdbc.query(WITHDRAWALS + """
                where w.reseller_id = ? order by (w.closed_at is null) desc, w.requested_at desc limit 12
                """, (rs, row) -> withdrawal(rs), reseller);
        long earned = revenue.sharesBetween(reseller, LEDGER_START, date.plusDays(1));
        long paid = paidTotal(reseller);
        var current = bill(reseller, period);
        long available = Math.max(0, revenue.sharesBetween(reseller, LEDGER_START, period.opensOn()) - paid);
        if (current != null && !current.voided()) {
            long remaining = current.payable() - current.paid();
            available = available >= remaining ? remaining : 0;
        }
        var payout = changes.status(reseller, account(reseller), hasApprovedOpenBill(reseller) || changes.archived(reseller));
        if (pending(reseller) != null || paused(current) || payout.pendingKind()!=null) available = 0;
        return new Wallet(earned, paid, earned - paid, available, month.toString(), recent, payout);
    }

    private long paidTotal(UUID reseller) {
        return jdbc.queryForObject("""
                select coalesce(sum(amount_cents), 0) from saas_reseller_settlement_payments where reseller_id = ?
                """, Long.class, reseller);
    }

    private Withdrawal pending(UUID reseller) {
        return jdbc.query(WITHDRAWALS + "where w.reseller_id = ? and w.closed_at is null",
                (rs, row) -> withdrawal(rs), reseller).stream().findFirst().orElse(null);
    }

    @Transactional
    public Withdrawal withdraw(UUID user, UUID key, ApplyWithdrawal request) {
        var reseller = revenue.activeResellerId(user);
        requirePartner(reseller, true);
        var existing = jdbc.query(WITHDRAWALS + "where w.reseller_id = ? and w.request_key = ?",
                (rs, row) -> withdrawal(rs), reseller, key).stream().findFirst().orElse(null);
        if (existing != null) {
            if (existing.month().equals(request.month()) && existing.amountCents() == request.amountCents()) return existing;
            throw conflict("WITHDRAWAL_KEY_REUSED", "申请内容已变更，请刷新后重新申请");
        }
        var wallet = partnerWallet(reseller);
        if (!wallet.month().equals(request.month()) || wallet.availableCents() != request.amountCents()) {
            throw conflict("WITHDRAWAL_CHANGED", "已有申请或可提现金额已变化，请刷新后核对");
        }
        var period = period(wallet.month());
        var current = bill(reseller, period);
        jdbc.update("""
                insert into saas_reseller_withdrawals(reseller_id, request_key, requested_by, period_start, amount_cents, paid_before_cents)
                values (?, ?, ?, ?, ?, ?)
                """, reseller, key, user, period.month().atDay(1), request.amountCents(), current == null ? 0 : current.paid());
        var created = pending(reseller);
        audit.record(user, "SAAS_WITHDRAWAL_REQUEST", "RESELLER", reseller,
                wallet.month() + " 申请提现 " + request.amountCents() + " 分，申请号 " + created.id());
        return created;
    }

    @Transactional
    public void rejectWithdrawal(UUID id, UUID actor, String reason) {
        requireFinance(actor);
        var reseller = jdbc.queryForList("select reseller_id from saas_reseller_withdrawals where id = ?", UUID.class, id)
                .stream().findFirst().orElseThrow(() -> error(HttpStatus.NOT_FOUND, "WITHDRAWAL_NOT_FOUND", "申请不存在"));
        requirePartner(reseller, true);
        var request = pending(reseller);
        if (request == null || !request.id().equals(id) || !request.status().equals("PENDING")) {
            throw conflict("WITHDRAWAL_CHANGED", "申请已处理或已生成账单，请刷新后核对");
        }
        closeWithdrawal(reseller, period(request.month()), clean(reason));
        audit.record(actor, "SAAS_WITHDRAWAL_REJECT", "RESELLER", reseller, "退回提现申请 " + id);
    }

    private void closeWithdrawal(UUID reseller, Period period, String reason) {
        jdbc.update("""
                update saas_reseller_withdrawals set closed_at = statement_timestamp(), rejection_reason = ?
                where reseller_id = ? and period_start = ? and closed_at is null
                """, reason, reseller, period.month().atDay(1));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Workspace workspace(UUID reseller, UUID actor, String month) {
        requirePartner(reseller, false);
        return workspace(reseller, access(actor), period(month));
    }

    @Transactional(readOnly = true)
    public FinanceOverview financeOverview(LocalDate requestedFrom, LocalDate requestedTo) {
        var end = requestedTo == null ? today() : requestedTo;
        var start = requestedFrom == null ? end.withDayOfMonth(1) : requestedFrom;
        if (start.isAfter(end) || start.isBefore(LEDGER_START) || java.time.temporal.ChronoUnit.DAYS.between(start, end) > 366) {
            throw error(HttpStatus.BAD_REQUEST, "INVALID_FINANCE_RANGE", "请选择一年以内的有效日期范围");
        }
        var exclusiveEnd = end.plusDays(1);
        var totals = jdbc.queryForObject("""
                with events as (
                    select e.entry_on, e.kind, e.amount_cents,
                           case when o.id is not null then 'SUBSCRIPTION'
                                when c.company_id is null then 'PERSONAL' else 'COMPANY' end as source,
                           (s.order_id is not null or r.order_id is not null) as allocated,
                           coalesce(s.province_share_cents, r.province_share_cents, 0) as province_share,
                           coalesce(s.city_share_cents, r.city_share_cents, 0) as city_share,
                           coalesce(s.headquarters_share_cents, r.headquarters_share_cents, 0) as headquarters_share
                    from saas_order_revenue_events e
                    left join saas_orders o on o.id = e.order_id
                    left join credit_recharge_orders c on c.id = e.order_id
                    left join saas_order_revenue_shares s on s.order_id = e.order_id
                    left join credit_recharge_revenue_shares r on r.order_id = e.order_id
                    where e.entry_on >= ? and e.entry_on < ?
                )
                select coalesce(sum(amount_cents) filter (where kind='RECEIPT'),0),
                       coalesce(-sum(amount_cents) filter (where kind='REFUND'),0),
                       coalesce(sum(amount_cents) filter (where kind='RECEIPT' and source='SUBSCRIPTION'),0),
                       coalesce(sum(amount_cents) filter (where kind='RECEIPT' and source='PERSONAL'),0),
                       coalesce(sum(amount_cents) filter (where kind='RECEIPT' and source='COMPANY'),0),
                       coalesce(sum(province_share) filter (where kind='RECEIPT'),0),
                       coalesce(sum(city_share) filter (where kind='RECEIPT'),0),
                       coalesce(sum(headquarters_share) filter (where kind='RECEIPT' and allocated),0),
                       coalesce(sum(amount_cents) filter (where kind='RECEIPT' and not allocated),0),
                       count(*) filter (where kind='RECEIPT' and not allocated)
                from events
                """, (rs, row) -> new long[] {
                rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getLong(4), rs.getLong(5),
                rs.getLong(6), rs.getLong(7), rs.getLong(8), rs.getLong(9), rs.getLong(10)
        }, start, exclusiveEnd);

        var trends = jdbc.query("""
                with events as (
                    select e.entry_on, e.kind, e.amount_cents,
                           (s.order_id is not null or r.order_id is not null) as allocated,
                           coalesce(s.province_share_cents, r.province_share_cents, 0) as province_share,
                           coalesce(s.city_share_cents, r.city_share_cents, 0) as city_share,
                           coalesce(s.headquarters_share_cents, r.headquarters_share_cents, 0) as headquarters_share
                    from saas_order_revenue_events e
                    left join saas_order_revenue_shares s on s.order_id = e.order_id
                    left join credit_recharge_revenue_shares r on r.order_id = e.order_id
                    where e.entry_on >= ? and e.entry_on < ?
                )
                select entry_on,
                       coalesce(sum(amount_cents) filter (where kind='RECEIPT'),0),
                       coalesce(-sum(amount_cents) filter (where kind='REFUND'),0),
                       coalesce(sum(province_share) filter (where kind='RECEIPT'),0),
                       coalesce(sum(city_share) filter (where kind='RECEIPT'),0),
                       coalesce(sum(headquarters_share) filter (where kind='RECEIPT' and allocated),0),
                       coalesce(sum(amount_cents) filter (where kind='RECEIPT' and not allocated),0)
                from events group by entry_on order by entry_on
                """, (rs, row) -> {
                    var received = rs.getLong(2);
                    var refunded = rs.getLong(3);
                    return new FinanceTrend(rs.getObject(1, LocalDate.class), received, refunded,
                            received - refunded, rs.getLong(4), rs.getLong(5), rs.getLong(6), rs.getLong(7));
                }, start, exclusiveEnd);

        var payout = jdbc.queryForObject("""
                select coalesce(sum(amount_cents),0)
                from saas_reseller_settlement_payments where paid_on >= ? and paid_on < ?
                """, Long.class, start, exclusiveEnd);
        var pending = jdbc.queryForObject("""
                select count(*), coalesce(sum(greatest(0, w.amount_cents - (coalesce(b.paid_cents,0) - w.paid_before_cents))),0)
                from saas_reseller_withdrawals w
                left join saas_reseller_settlement_bills b
                  on b.reseller_id=w.reseller_id and b.period_start=w.period_start and not b.voided
                where w.closed_at is null
                """, (rs, row) -> new long[] { rs.getLong(1), rs.getLong(2) });
        var openBills = jdbc.queryForObject("""
                select count(*), coalesce(sum(payable_cents-paid_cents),0)
                from saas_reseller_settlement_bills
                where not voided and paid_cents < payable_cents
                """, (rs, row) -> new long[] { rs.getLong(1), rs.getLong(2) });
        var pendingOrders = jdbc.queryForObject("""
                select count(*) + (select count(*) from saas_unreceipted_manual_orders),
                       count(*) filter (where payment_channel in ('WECHAT','ALIPAY'))
                from saas_orders where status='PENDING'
                """, (rs, row) -> new long[] { rs.getLong(1), rs.getLong(2) });
        var missingReceipts = jdbc.queryForObject("""
                select count(*) from saas_reseller_settlement_payments
                where paid_on >= ? and paid_on < ? and bill_id is not null
                  and nullif(trim(receipt_file_name),'') is null
                """, Long.class, start, exclusiveEnd);

        var alerts = new ArrayList<FinanceAlert>();
        if (totals[8] > 0) alerts.add(new FinanceAlert("UNALLOCATED_RECEIPTS", "HIGH", "有实收尚未分账",
                "请核对收款地区、代理归属和分账记录后再完成月结。", totals[9], totals[8]));
        if (pendingOrders[0] > 0) alerts.add(new FinanceAlert("PENDING_SUBSCRIPTIONS", "MEDIUM", "有待处理订阅订单",
                "请审核申请、登记人工实收或核对在线支付状态。", pendingOrders[0], 0));
        if (pending[0] > 0) alerts.add(new FinanceAlert("PENDING_WITHDRAWALS", "HIGH", "有待处理提现申请",
                "总部需要完成审批或登记外部汇款结果。", pending[0], pending[1]));
        if (openBills[0] > 0) alerts.add(new FinanceAlert("OPEN_SETTLEMENT_BILLS", "MEDIUM", "有未完成代理结算单",
                "请完成财务复核、总经理审批和线下汇款。", openBills[0], openBills[1]));
        if (missingReceipts > 0) alerts.add(new FinanceAlert("MISSING_BANK_RECEIPTS", "MEDIUM", "有汇款缺少电子回单",
                "请上传银行回单，便于代理核对和审计留档。", missingReceipts, 0));
        var net = totals[0] - totals[1];
        return new FinanceOverview(start, end, totals[0], totals[1], net,
                totals[2], totals[3], totals[4], totals[5], totals[6], totals[7], totals[8], totals[9],
                payout == null ? 0 : payout, pending[0], pending[1], openBills[0], openBills[1],
                pendingOrders[0], pendingOrders[1], missingReceipts, trends, List.copyOf(alerts));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Reconciliation reconciliation(String rawMonth) {
        var period = period(rawMonth);
        var start = period.startsOn();
        var end = period.endsOn().plusDays(1);
        var receipts = jdbc.queryForObject("""
                select coalesce(sum(amount_cents) filter (where kind = 'RECEIPT'), 0) as received,
                       coalesce(-sum(amount_cents) filter (where kind = 'REFUND'), 0) as refunded
                from saas_order_revenue_events where entry_on >= ? and entry_on < ?
                """, (rs, row) -> new ReceiptTotals(rs.getLong("received"), rs.getLong("refunded")), start, end);
        var paymentsByReseller = jdbc.query("""
                select payment.reseller_id, payment.amount_cents, payment.paid_on, payment.reference, payment.bank_receipt_reference,
                       payment.receipt_file_name, payment.receipt_uploaded_at
                from saas_reseller_settlement_bills bill
                join saas_reseller_settlement_payments payment on payment.bill_id = bill.id
                where bill.period_start = ? and not bill.voided
                order by payment.paid_on, payment.reference
                """, rs -> {
                    var payments = new HashMap<UUID, List<Payment>>();
                    while (rs.next()) {
                        payments.computeIfAbsent(rs.getObject("reseller_id", UUID.class), ignored -> new ArrayList<>())
                                .add(new Payment(rs.getLong("amount_cents"), rs.getObject("paid_on", LocalDate.class),
                                        rs.getString("reference"), rs.getString("bank_receipt_reference"),
                                        rs.getString("receipt_file_name"), rs.getTimestamp("receipt_uploaded_at") == null ? null : rs.getTimestamp("receipt_uploaded_at").toInstant()));
                    }
                    return payments;
                }, period.month().atDay(1));
        var rows = jdbc.query("""
                with period_allocations as (
                    select share.province_reseller_id, share.city_reseller_id,
                           case when event.kind = 'REFUND' then -share.province_share_cents else share.province_share_cents end as province_share,
                           case when event.kind = 'REFUND' then -share.city_share_cents else share.city_share_cents end as city_share
                    from saas_order_revenue_events event
                    join saas_order_revenue_shares share using (order_id)
                    where event.kind = 'RECEIPT' and event.entry_on >= ? and event.entry_on < ?
                    union all
                    select share.province_reseller_id, share.city_reseller_id,
                           share.province_share_cents, share.city_share_cents
                    from saas_order_revenue_events event
                    join credit_recharge_revenue_shares share using (order_id)
                    where event.kind = 'RECEIPT' and event.entry_on >= ? and event.entry_on < ?
                ), partner_totals as (
                    select allocation.reseller_id, sum(allocation.share) as share
                    from period_allocations
                    cross join lateral (values (province_reseller_id, province_share),
                                               (city_reseller_id, city_share)) allocation(reseller_id, share)
                    where allocation.reseller_id is not null
                    group by allocation.reseller_id
                ), bills as (
                    select reseller_id, payable_cents, paid_cents, manager_actor, finance_actor
                    from saas_reseller_settlement_bills where period_start = ? and not voided
                ), participants as (
                    select reseller_id from partner_totals
                    union select reseller_id from bills
                )
                select partner.id, partner.name, partner.code, coalesce(totals.share, 0) as share,
                       coalesce(bills.payable_cents, 0) as payable, coalesce(bills.paid_cents, 0) as paid,
                       case when bills.reseller_id is null then null
                            when bills.paid_cents = bills.payable_cents then 'PAID'
                            when bills.paid_cents > 0 then 'PARTIALLY_PAID'
                            when bills.manager_actor is not null then 'APPROVED'
                            when bills.finance_actor is not null then 'MANAGER_REVIEW'
                            else 'FINANCE_REVIEW'
                       end as status
                from participants
                join reseller_partners partner on partner.id = participants.reseller_id
                left join partner_totals totals on totals.reseller_id = partner.id
                left join bills on bills.reseller_id = partner.id
                order by partner.name, partner.code
                """, (rs, row) -> {
                    var id = rs.getObject("id", UUID.class);
                    long payable = rs.getLong("payable");
                    long paid = rs.getLong("paid");
                    var status = rs.getString("status");
                    return new ReconciliationRow(id, rs.getString("name"), rs.getString("code"),
                            rs.getLong("share"), payable, paid, payable - paid,
                            status == null ? null : Status.valueOf(status), paymentsByReseller.getOrDefault(id, List.of()));
                }, start, end, start, end, period.month().atDay(1));
        long shares = rows.stream().mapToLong(ReconciliationRow::shareCents).sum();
        long payable = rows.stream().mapToLong(ReconciliationRow::payableCents).sum();
        long paid = rows.stream().mapToLong(ReconciliationRow::paidCents).sum();
        long outstanding = rows.stream().mapToLong(ReconciliationRow::outstandingCents).sum();
        return new Reconciliation(start, period.endsOn(), receipts.received(), receipts.refunded(),
                receipts.received() - receipts.refunded(),
                shares, payable, paid, outstanding, rows, finance(period, receipts, shares), pendingDisputes(), changes.tasks());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PortalBill portalBill(UUID user, String month) {
        var reseller = revenue.activeResellerId(user);
        var period = period(month);
        var row = bill(reseller, period);
        return new PortalBill(period.startsOn(), period.endsOn(), period.plannedPayOn(),
                row == null ? null : row.status(), row == null ? null : row.accrued(),
                row == null ? null : row.payable(), row == null ? null : row.paid(),
                row == null ? null : row.revision(), disputes(row), row == null ? List.of() : jdbc.query("""
                    select receipt_id, paid_on, amount_cents, receipt_object_key is not null
                    from saas_reseller_settlement_payments where bill_id = ? and reseller_id = ?
                    order by paid_on desc, receipt_id
                    """, (rs, i) -> new PortalTransfer(rs.getObject(1, UUID.class), rs.getObject(2, LocalDate.class),
                            rs.getLong(3), rs.getBoolean(4)), row.id(), reseller));
    }

    public record Statement(String name, String code, LocalDate startsOn, LocalDate endsOn, Instant generatedAt,
                            List<RevenueEntry> entries, PortalBill bill, List<Withdrawal> withdrawals) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Statement statement(UUID user, String month, StatementType type, IncomeSource source) {
        var owner = revenue.activeResellerId(user);
        var period = period(month);
        boolean settlement = type == StatementType.SETTLEMENT;
        if (settlement && source != IncomeSource.ALL)
            throw error(HttpStatus.BAD_REQUEST, "INVALID_SOURCE", "月结对账单需包含全部收入来源");
        var bill = settlement ? portalBill(user, month) : null;
        if (settlement && (bill.status() == null || bill.status() == Status.VOID))
            throw conflict("BILL_UNAVAILABLE", "本期暂无有效账单，请刷新核对");
        var start = settlement ? period.startsOn() : period.month().atDay(1);
        var end = settlement ? period.endsOn() : period.month().atEndOfMonth();
        var entries = revenue.entryRows(owner, start, end.plusDays(1), source, 50001, 0);
        if (entries.size() > 50000)
            throw conflict("EXPORT_TOO_LARGE", "单次导出超过五万条，请按收入来源分别导出明细或联系总部");
        List<Withdrawal> withdrawals = settlement ? monthlyWithdrawals(month, owner).stream()
                .map(ReportWithdrawal::request).toList() : List.of();
        return jdbc.queryForObject("select name,code from reseller_partners where id=?",
                (rs,n) -> new Statement(rs.getString("name"), rs.getString("code"), start, end,
                        Instant.now(), entries, bill, withdrawals), owner);
    }

    private Finance finance(Period period, ReceiptTotals receipts, long shares) {
        var start = period.startsOn();
        var end = period.opensOn();
        var totals = jdbc.queryForObject("""
                select coalesce(sum(e.amount_cents) filter (where c.id is null), 0),
                       coalesce(sum(e.amount_cents) filter (where c.id is not null and c.company_id is null), 0),
                       coalesce(sum(e.amount_cents) filter (where c.company_id is not null), 0),
                       coalesce(sum(coalesce(s.province_share_cents, r.province_share_cents, 0)), 0),
                       coalesce(sum(e.amount_cents) filter (where s.order_id is null and r.order_id is null), 0)
                from saas_order_revenue_events e
                left join credit_recharge_orders c on c.id = e.order_id
                left join saas_order_revenue_shares s using (order_id)
                left join credit_recharge_revenue_shares r using (order_id)
                where e.kind = 'RECEIPT' and e.entry_on >= ? and e.entry_on < ?
                """, (rs, i) -> new long[]{rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getLong(4), rs.getLong(5)}, start, end);
        var withdrawals = jdbc.queryForObject("""
                select count(*), count(*) filter (where w.closed_at is null),
                    coalesce(sum(w.amount_cents - (coalesce(b.paid_cents,0) - w.paid_before_cents))
                        filter (where w.closed_at is null), 0)
                from saas_reseller_withdrawals w left join saas_reseller_settlement_bills b
                  on w.reseller_id = b.reseller_id and w.period_start = b.period_start and not b.voided
                where w.period_start = ?
                """, (rs, i) -> new long[]{rs.getLong(1), rs.getLong(2), rs.getLong(3)}, period.month().atDay(1));
        var regions = jdbc.query("""
                select coalesce(s.province, r.province, c.registered_province_snapshot, o.registered_province_snapshot, '未标注') province,
                       coalesce(s.city, r.city, c.registered_city_snapshot, o.registered_city_snapshot, '未标注') city,
                       coalesce(sum(e.amount_cents) filter (where e.entry_on >= ?),0) current_amount,
                       coalesce(sum(e.amount_cents) filter (where e.entry_on < ?),0) previous_amount
                from saas_order_revenue_events e
                left join saas_orders o on o.id = e.order_id
                left join credit_recharge_orders c on c.id = e.order_id
                left join saas_order_revenue_shares s on s.order_id = e.order_id
                left join credit_recharge_revenue_shares r on r.order_id = e.order_id
                where e.kind = 'RECEIPT' and e.entry_on >= ? and e.entry_on < ?
                group by 1,2 order by current_amount desc,1,2
                """, (rs, i) -> new RegionIncome(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getLong(4)),
                start, start, start.minusMonths(1), end);
        return new Finance(totals[0], totals[1], totals[2], totals[3], shares - totals[3],
                receipts.received() - receipts.refunded() - shares - totals[4], totals[4],
                withdrawals[0], withdrawals[1], withdrawals[2], regions);
    }

    private List<Dispute> disputes(BillRow row) {
        if (row == null) return List.of();
        return jdbc.query("""
                select * from saas_settlement_disputes where bill_id = ? order by revision desc
                """, (rs, i) -> new Dispute(rs.getObject("id", UUID.class), rs.getInt("revision"),
                rs.getString("reason"), rs.getString("evidence_note"), rs.getTimestamp("submitted_at").toInstant(),
                rs.getString("decision") == null ? null : Decision.valueOf(rs.getString("decision")),
                rs.getString("reply"), rs.getTimestamp("resolved_at") == null ? null : rs.getTimestamp("resolved_at").toInstant()),
                row.id());
    }

    private List<DisputeTask> pendingDisputes() {
        return jdbc.query("""
                select b.reseller_id, p.name, p.code, to_char(b.period_start, 'YYYY-MM')
                from saas_settlement_disputes d join saas_reseller_settlement_bills b on b.id = d.bill_id
                join reseller_partners p on p.id = b.reseller_id where d.decision is null order by d.submitted_at
                """, (rs, i) -> new DisputeTask(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getString(4)));
    }

    private boolean paused(BillRow row) {
        return row != null && exists("select exists(select 1 from saas_settlement_disputes where bill_id = ? and decision is null)", row.id());
    }

    @Transactional
    public PortalBill dispute(UUID user, String month, SubmitDispute request) {
        var reseller = revenue.activeResellerId(user);
        requirePartner(reseller, true);
        var period = period(month);
        var row = checkRevision(reseller, period, request.revision());
        if (row.voided() || row.paid() == row.payable()) {
            throw conflict("SETTLEMENT_BILL_CLOSED", "已作废或结清的账单不能提出异议");
        }
        String reason = request.reason().strip();
        String evidence = request.evidenceNote() == null ? "" : request.evidenceNote().strip();
        var history = disputes(row);
        if (!history.isEmpty() && history.getFirst().revision() == row.revision()) {
            var last = history.getFirst();
            if (last.reason().equals(reason) && evidence.equals(last.evidenceNote())) return portalBill(user, month);
            throw conflict("DISPUTE_EXISTS", "该版账单已有异议记录，请刷新查看");
        }
        jdbc.update("""
                insert into saas_settlement_disputes(bill_id, revision, reason, evidence_note, submitted_by)
                values (?, ?, ?, ?, ?)
                """, row.id(), row.revision(), reason, evidence, user);
        audit.record(user, "SAAS_DISPUTE_SUBMIT", "RESELLER", reseller, month + " 第 " + row.revision() + " 版账单提出异议，暂停汇款");
        return portalBill(user, month);
    }

    @Transactional
    public Workspace resolve(UUID reseller, UUID actor, String month, ResolveDispute request) {
        var access = requireFinance(actor);
        requirePartner(reseller, true);
        var period = period(month);
        var row = checkRevision(reseller, period, request.revision());
        int changed = jdbc.update("""
                update saas_settlement_disputes set decision = ?, reply = ?, resolved_by = ?, resolved_at = statement_timestamp()
                where id = ? and bill_id = ? and revision = ? and decision is null
                """, request.decision().name(), request.reply().strip(), actor, request.id(), row.id(), row.revision());
        if (changed != 1) throw conflict("DISPUTE_CHANGED", "异议已处理或账单不匹配，请刷新");
        if (request.decision() == Decision.ACCEPTED && row.paid() == 0) {
            var info = amounts(reseller, period);
            var account = account(reseller);
            if (info.available() <= 0 || account == null) throw conflict("SETTLEMENT_CANNOT_REFRESH", "请先核对可付余额和签约账户");
            replaceBill(row, info, account);
        }
        audit.record(actor, "SAAS_DISPUTE_" + request.decision(), "RESELLER", reseller, month + " 处理账单异议 " + request.id());
        return workspace(reseller, access, period);
    }

    @Transactional
    public Wallet requestAccount(UUID user, AccountChange request) {
        var reseller = revenue.activeResellerId(user);
        requirePartner(reseller,true);
        var month = YearMonth.parse(partnerWallet(reseller).month());
        proposeAccount(reseller,user,month,normalized(request.account()),request.reason().strip());
        return partnerWallet(reseller);
    }

    @Transactional
    public Workspace requestResellerAccount(UUID reseller, UUID actor, String rawMonth, AccountChange request) {
        var period = period(rawMonth);
        var access = requireFinance(actor);
        requirePartner(reseller,true);
        proposeAccount(reseller,actor,period.month(),normalized(request.account()),request.reason().strip());
        return workspace(reseller,access,period);
    }

    private PayoutAccount normalized(PayoutAccount request) {
        return new PayoutAccount(clean(request.accountHolder()), clean(request.bankName()),
                request.accountLastFour(), clean(request.contractReference()));
    }

    private void requireNoChange(UUID reseller) {
        if (changes.pending(reseller)) throw conflict("CHANGE_PENDING", "该代理有待审核的收款账户或汇款更正申请");
    }

    private void requireMutable(UUID reseller) {
        if (changes.archived(reseller)) throw conflict("RESELLER_ARCHIVED", "该代理已完成退出结算");
    }

    private void proposeAccount(UUID reseller, UUID actor, YearMonth month, PayoutAccount proposed, String reason) {
        requireMutable(reseller);
        requireNoChange(reseller);
        var current = account(reseller);
        if (current==null) throw conflict("ACCOUNT_MISSING","请联系总部首次登记签约账户");
        if (proposed.equals(current)) throw conflict("ACCOUNT_UNCHANGED", "收款账户资料没有变化");
        if (hasApprovedOpenBill(reseller))
            throw conflict("SETTLEMENT_ACCOUNT_LOCKED", "请先处理已确认的账单，再修改收款账户");
        var id = changes.proposeAccount(reseller,month,actor,current,proposed,reason);
        audit.record(actor,"SAAS_CHANGE_REQUEST","RESELLER",reseller,"收款账户申请 " + id);
    }

    @Transactional
    public Workspace saveAccount(UUID reseller, UUID actor, String month, PayoutAccount request) {
        var period = period(month);
        var access = requireFinance(actor);
        requirePartner(reseller, true);
        requireMutable(reseller);
        var account = normalized(request);
        var current = account(reseller);
        if (!java.util.Objects.equals(current,account) && changes.pending(reseller))
            throw conflict("CHANGE_PENDING","该代理有待审批的收款账户或汇款更正申请");
        if (current == null) {
            writeAccount(reseller,account);
            audit.record(actor, "SAAS_PAYOUT_ACCOUNT_SET", "RESELLER", reseller, "首次登记签约收款账户资料");
        } else if (!current.equals(account)) {
            proposeAccount(reseller,actor,period.month(),account,"总部财务申请变更签约收款账户");
        }
        return workspace(reseller, access, period);
    }

    private void writeAccount(UUID reseller, PayoutAccount account) {
        jdbc.update("""
                insert into saas_reseller_payout_accounts(reseller_id, account_holder, bank_name, account_last_four, contract_reference)
                values (?, ?, ?, ?, ?)
                on conflict (reseller_id) do update set account_holder = excluded.account_holder, bank_name = excluded.bank_name,
                    account_last_four = excluded.account_last_four, contract_reference = excluded.contract_reference
                """, reseller, account.accountHolder(), account.bankName(), account.accountLastFour(), account.contractReference());
    }

    @Transactional
    public Workspace correctPayment(UUID reseller, UUID actor, String month, CorrectPayment request) {
        var access = requireFinance(actor);
        var period = period(month);
        requirePartner(reseller, true);
        requireNoChange(reseller);
        var row = validateCorrection(reseller,period,request);
        var id = changes.proposePayment(reseller,period.month(),actor,row.id(),request);
        audit.record(actor,"SAAS_CHANGE_REQUEST","RESELLER",reseller,month+" 汇款更正申请 "+id+"，"
                +request.previousCents()+" → "+request.proposedCents()+" 分");
        return workspace(reseller,access,period);
    }

    private BillRow validateCorrection(UUID reseller, Period period, CorrectPayment request) {
        requireMutable(reseller);
        var row = requireBill(reseller,period,request.revision());
        long delta = request.proposedCents()-request.previousCents();
        if (row.voided() || row.paid()==0 || delta==0 || payments(row.id()).stream().noneMatch(p ->
                p.reference().equals(request.reference()) && p.amountCents()==request.previousCents()))
            throw conflict("PAYMENT_CHANGED","原流水或金额不匹配，请刷新并核对实际汇款金额");
        if (row.paid()+delta>row.payable() || delta>amounts(reseller,period).available())
            throw conflict("SETTLEMENT_EXCEEDS_BALANCE","更正金额超过账单应付或当前可付余额");
        if (!row.account().equals(account(reseller)) || exists("""
                select exists(select 1 from saas_reseller_settlement_bills
                  where reseller_id=? and id<>? and not voided and paid_cents<payable_cents)
                or exists(select 1 from saas_reseller_withdrawals where reseller_id=? and
                  ((period_start<>? and closed_at is null) or (period_start=? and rejection_reason is null
                    and (paid_before_cents>? or paid_before_cents+amount_cents<>?))))
                """,reseller,row.id(),reseller,period.month().atDay(1),period.month().atDay(1),
                row.paid()+delta,row.payable()))
            throw conflict("CORRECTION_CONFLICT","账户已变更、存在其他在办账期或提现基数冲突，请先核对");
        if (jdbc.queryForObject("select sum(amount_cents) from saas_reseller_settlement_payments where bill_id=?",
                Long.class,row.id()) != row.paid())
            throw conflict("PAYMENT_TOTAL_MISMATCH","汇款合计与账单不一致，请先核对");
        return row;
    }

    @Transactional
    public Workspace decideChange(UUID reseller, UUID actor, String month, DecideChange request) {
        var access = access(actor);
        if (!access.manager()) throw forbidden();
        var period = period(month);
        requirePartner(reseller,true);
        var change = changes.history(reseller,period.month()).stream().filter(c -> c.id().equals(request.id())
                && c.month().equals(month) && c.decision()==null).findFirst()
                .orElseThrow(() -> conflict("CHANGE_STALE","申请已处理或账期不匹配，请刷新"));
        if (actor.equals(change.requestedBy())) throw forbidden();
        if (request.decision()==Decision.ACCEPTED) {
            if (change.kind().equals("ACCOUNT")) approveAccount(reseller,change);
            else applyCorrection(reseller,period,change);
        }
        changes.decide(actor,request);
        audit.record(actor,"SAAS_CHANGE_"+request.decision(),"RESELLER",reseller,
                month+" "+(change.kind().equals("ACCOUNT") ? "收款账户" : "汇款更正")+" 申请 "+change.id());
        return workspace(reseller,access,period);
    }

    private void approveAccount(UUID reseller, Change change) {
        requireMutable(reseller);
        if (hasApprovedOpenBill(reseller) || !java.util.Objects.equals(account(reseller),change.previousAccount()))
            throw conflict("SETTLEMENT_ACCOUNT_LOCKED","原账户或账单状态已变化，请退回后重新申请");
        if (exists("""
                select exists(select 1 from saas_settlement_disputes d join saas_reseller_settlement_bills b
                  on b.id=d.bill_id where b.reseller_id=? and d.decision is null)
                """,reseller)) throw conflict("SETTLEMENT_DISPUTED","请先处理账单异议");
        var next = change.proposedAccount();
        writeAccount(reseller,next);
        // The account is partner-wide. The open bill can be in a different month from the request.
        jdbc.update("""
                update saas_reseller_settlement_bills set account_holder=?,bank_name=?,account_last_four=?,
                    contract_reference=?,revision=revision+1,finance_actor=null,finance_at=null
                where reseller_id=? and paid_cents=0 and not voided and manager_actor is null
                """,next.accountHolder(),next.bankName(),next.accountLastFour(),next.contractReference(),reseller);
    }

    private void applyCorrection(UUID reseller, Period period, Change change) {
        var request = new CorrectPayment(change.revision(),change.reference(),change.previousCents(),
                change.proposedCents(),change.reason());
        var row = validateCorrection(reseller,period,request);
        long total = row.paid()+change.proposedCents()-change.previousCents();
        // Preserve the bank identifiers, receipt object and payment date. The change holds both amounts.
        if (jdbc.update("""
                update saas_reseller_settlement_payments set amount_cents=?
                where bill_id=? and reference=? and amount_cents=?
                """,change.proposedCents(),row.id(),change.reference(),change.previousCents())!=1)
            throw conflict("PAYMENT_CHANGED","流水已变化，请刷新");
        jdbc.update("update saas_reseller_settlement_bills set paid_cents=?,revision=revision+1 where id=?",total,row.id());
        if (total==row.payable()) closeWithdrawal(reseller,period,null);
        else if (row.paid()==row.payable()) {
            jdbc.update("""
                    update saas_reseller_withdrawals set closed_at=null where reseller_id=? and period_start=?
                      and rejection_reason is null and closed_at is not null
                    """,reseller,period.month().atDay(1));
        }
    }

    @Transactional
    public Workspace generate(UUID reseller, UUID actor, String month) {
        var period = period(month);
        var access = requireFinance(actor);
        requirePartner(reseller, true);
        requireNoChange(reseller);
        requireMutable(reseller);
        var current = bill(reseller, period);
        if (current != null && !current.voided()) return workspace(reseller, access, period);
        var info = amounts(reseller, period);
        var account = account(reseller);
        var blocker = generationBlocker(reseller, period, account, info);
        if (blocker != null) throw conflict("SETTLEMENT_CANNOT_GENERATE", blocker);
        saveGeneratedBill(reseller, actor, period, false, current, info, account);
        return workspace(reseller, access, period);
    }

    private UUID saveGeneratedBill(UUID reseller, UUID actor, Period period, boolean automatic,
                                   BillRow current, Amounts info, PayoutAccount account) {
        UUID billId;
        if (current == null) {
            billId = jdbc.queryForObject("""
                    insert into saas_reseller_settlement_bills(reseller_id, period_start, accrued_cents, payable_cents,
                        account_holder, bank_name, account_last_four, contract_reference)
                    values (?, ?, ?, ?, ?, ?, ?, ?) returning id
                    """, UUID.class, reseller, period.month().atDay(1), info.accrued(), info.available(),
                    account.accountHolder(), account.bankName(), account.accountLastFour(), account.contractReference());
        } else {
            replaceBill(current, info, account);
            billId = current.id();
        }
        audit.record(actor, automatic ? "SAAS_SETTLEMENT_BILL_AUTO_GENERATE" : "SAAS_SETTLEMENT_BILL_GENERATE", "RESELLER", reseller,
                "生成 " + period.month() + " 月结账单，应付 " + info.available() + " 分");
        return billId;
    }

    @Transactional
    public Workspace refreshOrVoid(UUID reseller, UUID actor, String month, ReviewRequest request, boolean voidBill) {
        var period = period(month);
        var access = requireFinance(actor);
        requirePartner(reseller, true);
        requireNoChange(reseller);
        var current = requireBill(reseller, period, request.revision());
        if (current.paid() > 0 || current.voided()) throw conflict("SETTLEMENT_BILL_CLOSED", "仅可调整尚未打款且未作废的账单");
        if (voidBill) {
            closeWithdrawal(reseller, period, "总部已作废未付款账单，请核对后重新申请");
            jdbc.update("update saas_reseller_settlement_bills set voided = true, revision = revision + 1 where id = ?", current.id());
        } else {
            var account = account(reseller);
            var info = amounts(reseller, period);
            if (account == null || info.available() == 0) {
                throw conflict("SETTLEMENT_CANNOT_REFRESH", "请先核对可付余额及签约收款账户");
            }
            replaceBill(current, info, account);
        }
        audit.record(actor, voidBill ? "SAAS_SETTLEMENT_BILL_VOID" : "SAAS_SETTLEMENT_BILL_REFRESH",
                "RESELLER", reseller, period.month() + (voidBill ? " 月结账单作废" : " 月结账单更新并重新复核"));
        return workspace(reseller, access, period);
    }

    @Transactional
    public Workspace review(UUID reseller, UUID actor, String month, ReviewRequest request, boolean byManager) {
        var period = period(month);
        var access = access(actor);
        if (byManager ? !access.manager() : !access.finance()) throw forbidden();
        requirePartner(reseller, true);
        requireNoChange(reseller);
        var current = requireBill(reseller, period, request.revision());
        var expected = byManager ? Status.MANAGER_REVIEW : Status.FINANCE_REVIEW;
        if (current.status() != expected || (byManager && actor.equals(current.financeActor()))) {
            throw conflict("SETTLEMENT_REVIEW_ORDER", "请由财务先复核，再由另一名总经理账号确认");
        }
        requirePayoutReady(reseller, period, current, current.payable());
        var sql = byManager
                ? "update saas_reseller_settlement_bills set manager_actor = ?, manager_at = statement_timestamp() where id = ?"
                : "update saas_reseller_settlement_bills set finance_actor = ?, finance_at = statement_timestamp() where id = ?";
        jdbc.update(sql, actor, current.id());
        audit.record(actor, byManager ? "SAAS_SETTLEMENT_MANAGER_CONFIRM" : "SAAS_SETTLEMENT_FINANCE_REVIEW",
                "RESELLER", reseller, period.month() + " 月结账单第 " + current.revision() + " 版");
        return workspace(reseller, access, period);
    }

    @Transactional
    public Workspace recordPayment(UUID reseller, UUID actor, String month, PaymentRequest request) {
        var period = period(month);
        var access = requireFinance(actor);
        requirePartner(reseller, true);
        requireNoChange(reseller);
        var current = requireBill(reseller, period, request.revision());
        if (!current.account().equals(account(reseller))) throw conflict("SETTLEMENT_ACCOUNT_CHANGED","请先核对签约收款账户");
        var payment = new Payment(request.amountCents(), request.paidOn(), clean(request.reference()), clean(request.bankReceiptReference()), null, null);
        if (payments(current.id()).stream().anyMatch(existing -> existing.amountCents() == payment.amountCents()
                && existing.paidOn().equals(payment.paidOn()) && existing.reference().equals(payment.reference())
                && existing.bankReceiptReference().equals(payment.bankReceiptReference()))) return workspace(reseller, access, period);
        if (current.status() != Status.APPROVED && current.status() != Status.PARTIALLY_PAID) {
            throw conflict("SETTLEMENT_PAYMENT_NOT_APPROVED", "账单须经双人确认且处于待打款状态");
        }
        if (payment.paidOn().isBefore(current.managerApprovedOn()) || payment.paidOn().isAfter(today())) {
            throw error(HttpStatus.BAD_REQUEST, "INVALID_SETTLEMENT_DATE", "打款日期须在总经理确认当天至今天之间");
        }
        if (payment.amountCents() > current.payable() - current.paid()) {
            throw conflict("SETTLEMENT_EXCEEDS_BALANCE", "金额超过账单未付金额");
        }
        boolean reducedBalance = payment.amountCents() > amounts(reseller, period).available();
        if (reducedBalance && !request.confirmReducedBalance()) {
            throw conflict("SETTLEMENT_BALANCE_REDUCED", "当前可付余额已降低。若银行已完成打款，请刷新后核对回单并确认登记");
        }
        try {
            jdbc.update("""
                    insert into saas_reseller_settlement_payments(reseller_id, period_start, amount_cents, paid_on,
                        reference, bill_id, bank_receipt_reference)
                    values (?, ?, ?, ?, ?, ?, ?)
                    """, reseller, period.month().atDay(1), payment.amountCents(), payment.paidOn(),
                    payment.reference(), current.id(), payment.bankReceiptReference());
        } catch (DuplicateKeyException exception) {
            throw conflict("SETTLEMENT_REFERENCE_EXISTS", "打款流水号或银行回单编号已登记");
        }
        jdbc.update("update saas_reseller_settlement_bills set paid_cents = paid_cents + ? where id = ?",
                payment.amountCents(), current.id());
        if (current.paid() + payment.amountCents() == current.payable()) {
            closeWithdrawal(reseller, period, null);
        }
        audit.record(actor, "SAAS_SETTLEMENT_BANK_RECEIPT", "RESELLER", reseller,
                "核销 " + period.month() + " 账单 " + payment.amountCents() + " 分，打款日期 " + payment.paidOn()
                        + (reducedBalance ? "；财务确认余额下降后按实际银行回单登记" : ""));
        return workspace(reseller, access, period);
    }

    private Workspace workspace(UUID reseller, Access access, Period period) {
        var info = amounts(reseller, period);
        var account = account(reseller);
        var row = bill(reseller, period);
        var status = row == null ? null : row.status();
        boolean availableToGenerate = row == null || row.voided();
        long remaining = row == null ? 0 : row.payable() - row.paid();
        boolean sameAccount = row != null && row.account().equals(account);
        var history = disputes(row);
        boolean held = !history.isEmpty() && history.getFirst().decision() == null;
        boolean payoutReady = !held && sameAccount && info.available() >= remaining;
        boolean open = row != null && !row.voided() && remaining > 0;
        String blocker = availableToGenerate ? generationBlocker(reseller, period, account, info) : null;
        if (open && !sameAccount) blocker = "签约收款账户已变更，请更新账单并重新复核";
        else if (open && info.available() < remaining) blocker = "当前可付余额低于账单未付金额，请暂停新的转账并核对账务";
        if (held) blocker = "本期账单存在未处理异议，暂停审核与汇款";
        var view = row == null ? null : new Bill(row.id(), row.revision(), status, row.accrued(), row.payable(),
                row.paid(), row.managerApprovedOn(), row.account(), payments(row.id()));
        var log = changes.history(reseller,period.month());
        var pendingChange = log.isEmpty() || log.getFirst().decision()!=null ? null : log.getFirst();
        boolean free = pendingChange==null && !changes.archived(reseller);
        boolean finance = access.finance() && free && !held;
        if (pendingChange!=null) blocker = "该代理有待审批的变更，暂停出账、审核和汇款";
        return new Workspace(period.opensOn(), period.startsOn(), period.endsOn(), period.plannedPayOn(),
                info.accrued(), info.available(), blocker, account, view,
                finance && availableToGenerate && blocker == null,
                finance && open && row.paid() == 0 && account != null && info.available() > 0,
                finance && payoutReady && status == Status.FINANCE_REVIEW,
                free && access.manager() && payoutReady && status == Status.MANAGER_REVIEW,
                finance && sameAccount && (status == Status.APPROVED || status == Status.PARTIALLY_PAID),
                finance && open && row.paid() == 0,
                access.finance() && free && !hasApprovedOpenBill(reseller), history, held && access.finance(),log,
                pendingChange!=null && access.manager() && !access.actor().equals(pendingChange.requestedBy())
                    && pendingChange.month().equals(period.month().toString()),
                finance && sameAccount && row.paid()>0 && !row.voided());
    }

    private boolean hasApprovedOpenBill(UUID reseller) {
        return exists("""
                select exists(select 1 from saas_reseller_settlement_bills
                    where reseller_id = ? and not voided and manager_actor is not null and paid_cents < payable_cents)
                """, reseller);
    }

    private void requirePayoutReady(UUID reseller, Period period, BillRow current, long amount) {
        if (!current.account().equals(account(reseller))) {
            throw conflict("SETTLEMENT_ACCOUNT_CHANGED", "收款账户已变更，请更新账单并重新复核");
        }
        long remaining = current.payable() - current.paid();
        if (amount > remaining || amount > amounts(reseller, period).available()) {
            throw conflict("SETTLEMENT_EXCEEDS_BALANCE", "金额超过账单未付金额或当前可付余额");
        }
    }

    private Amounts amounts(UUID reseller, Period period) {
        var cutoff = period.opensOn().isAfter(today()) ? today().plusDays(1) : period.opensOn();
        long previousPayments = paidTotal(reseller);
        long accrued = revenue.sharesBetween(reseller, period.startsOn(), cutoff);
        long closed = revenue.sharesBetween(reseller, LEDGER_START, cutoff);
        long current = cutoff.isAfter(today()) ? closed : revenue.sharesBetween(reseller, LEDGER_START, today().plusDays(1));
        long available = Math.max(0, Math.min(closed, current) - previousPayments);
        var request = pending(reseller);
        if (request != null && request.month().equals(period.month().toString())) {
            long remaining = request.amountCents() - request.paidCents();
            available = available >= remaining ? remaining : 0;
        }
        return new Amounts(accrued, available);
    }

    private String generationBlocker(UUID reseller, Period period, PayoutAccount account, Amounts amounts) {
        if (today().isBefore(period.opensOn())) return "此账期尚未关账";
        if (changes.pending(reseller)) return "收款账户或汇款金额变更正在总部复核";
        var request = pending(reseller);
        if (request != null && !request.month().equals(period.month().toString())) {
            return "请先处理 " + request.month() + " 的提现申请";
        }
        if (account == null) return "请先登记代理签约收款账户";
        if (exists("""
                select exists(select 1 from saas_reseller_settlement_bills
                    where reseller_id = ? and not voided and paid_cents < payable_cents)
                """, reseller)) return "该代理仍有未结清的账单";
        return amounts.available() == 0 ? "本期无可付余额" : null;
    }

    private void replaceBill(BillRow bill, Amounts amounts, PayoutAccount account) {
        jdbc.update("""
                update saas_reseller_settlement_bills set accrued_cents = ?, payable_cents = ?, account_holder = ?,
                    bank_name = ?, account_last_four = ?, contract_reference = ?, revision = revision + 1, voided = false,
                    finance_actor = null, finance_at = null, manager_actor = null, manager_at = null where id = ?
                """, amounts.accrued(), amounts.available(), account.accountHolder(), account.bankName(),
                account.accountLastFour(), account.contractReference(), bill.id());
    }

    private PayoutAccount account(UUID reseller) {
        return jdbc.query("select * from saas_reseller_payout_accounts where reseller_id = ?",
                (rs, row) -> readAccount(rs), reseller).stream().findFirst().orElse(null);
    }

    private static PayoutAccount readAccount(ResultSet rs) throws SQLException {
        return new PayoutAccount(rs.getString("account_holder"), rs.getString("bank_name"),
                rs.getString("account_last_four"), rs.getString("contract_reference"));
    }

    private BillRow bill(UUID reseller, Period period) {
        return jdbc.query("""
                select *, (manager_at at time zone 'Asia/Shanghai')::date as manager_approved_on
                from saas_reseller_settlement_bills where reseller_id = ? and period_start = ?
                """, (rs, row) -> new BillRow(rs.getObject("id", UUID.class), rs.getInt("revision"), rs.getBoolean("voided"),
                rs.getLong("accrued_cents"), rs.getLong("payable_cents"), rs.getLong("paid_cents"),
                rs.getObject("finance_actor", UUID.class), rs.getObject("manager_approved_on", LocalDate.class),
                readAccount(rs)), reseller, period.month().atDay(1)).stream().findFirst().orElse(null);
    }

    private BillRow requireBill(UUID reseller, Period period, int revision) {
        var row = checkRevision(reseller, period, revision);
        if (paused(row)) throw conflict("SETTLEMENT_DISPUTED", "本期账单有异议，已暂停审核与汇款");
        return row;
    }

    private BillRow checkRevision(UUID reseller, Period period, int revision) {
        var current = bill(reseller, period);
        if (current == null) throw error(HttpStatus.NOT_FOUND, "SETTLEMENT_BILL_NOT_FOUND", "月结账单不存在");
        if (current.revision() != revision) throw conflict("SETTLEMENT_BILL_CHANGED", "账单已更新，请刷新后重新核对");
        return current;
    }

    private List<Payment> payments(UUID bill) {
        return jdbc.query("""
                select amount_cents, paid_on, reference, bank_receipt_reference, receipt_file_name, receipt_uploaded_at from saas_reseller_settlement_payments
                where bill_id = ? order by paid_on desc, reference
                """, (rs, row) -> new Payment(rs.getLong(1), rs.getObject(2, LocalDate.class), rs.getString(3), rs.getString(4),
                        rs.getString(5), rs.getTimestamp(6) == null ? null : rs.getTimestamp(6).toInstant()), bill);
    }

    private void requirePartner(UUID reseller, boolean lock) {
        if (jdbc.queryForList("select id from reseller_partners where id = ?" + (lock ? " for no key update" : ""),
                UUID.class, reseller).isEmpty()) throw error(HttpStatus.NOT_FOUND, "RESELLER_NOT_FOUND", "代理不存在");
    }

    private Access access(UUID actor) {
        var email = jdbc.query("""
                select coalesce(lower(trim(email)), '') from auth_users where id = ? and account_status = 'ACTIVE' and role = 'PLATFORM_ADMIN'
                """, (rs, row) -> rs.getString(1), actor).stream().findFirst().orElse("");
        boolean finance = financeEmails.contains(email);
        boolean manager = managerEmails.contains(email);
        return new Access(actor, finance && !manager, manager && !finance);
    }

    private Access requireFinance(UUID actor) {
        var access = access(actor);
        if (!access.finance()) throw forbidden();
        return access;
    }

    void requireFinanceAccess(UUID actor) { requireFinance(actor); }

    boolean hasFinanceAccess(UUID actor) { return access(actor).finance(); }

    private boolean exists(String sql, Object... args) {
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, args));
    }

    private static Set<String> emails(String csv) {
        return Arrays.stream(csv.split(",")).map(value -> value.strip().toLowerCase(Locale.ROOT))
                .filter(value -> !value.isEmpty()).collect(Collectors.toUnmodifiableSet());
    }

    static YearMonth settlementMonth(String raw) { return period(raw).month(); }

    private static Period period(String raw) {
        try {
            var month = YearMonth.parse(raw);
            if (month.getYear() >= 2000 && !month.isAfter(YearMonth.from(today()))) return new Period(month);
        } catch (DateTimeParseException ignored) {
            // Use the same validation response for malformed and out-of-range months.
        }
        throw error(HttpStatus.BAD_REQUEST, "INVALID_MONTH", "请选择有效的账单月份");
    }

    private static LocalDate today() {
        return LocalDate.now(BUSINESS_ZONE);
    }

    private static String clean(String raw) {
        var value = raw.strip();
        if (value.isEmpty() || value.chars().anyMatch(Character::isISOControl)) {
            throw error(HttpStatus.BAD_REQUEST, "INVALID_SETTLEMENT_TEXT", "请输入有效的账户资料或凭证编号");
        }
        return value;
    }

    private static BusinessApiException forbidden() {
        return error(HttpStatus.FORBIDDEN, "SETTLEMENT_ROLE_REQUIRED", "当前账号没有相应的结算权限");
    }

    private static BusinessApiException conflict(String code, String message) {
        return error(HttpStatus.CONFLICT, code, message);
    }

    private static BusinessApiException error(HttpStatus status, String code, String message) {
        return new BusinessApiException(status, code, message);
    }

    private record Access(UUID actor, boolean finance, boolean manager) { }
    private record ReceiptTotals(long received, long refunded) { }
    private record Amounts(long accrued, long available) { }
    private record Period(YearMonth month) {
        LocalDate startsOn() { return month.minusMonths(1).atDay(26); }
        LocalDate endsOn() { return month.atDay(25); }
        LocalDate opensOn() { return month.atDay(26); }
        LocalDate plannedPayOn() { return month.lengthOfMonth() < 30 ? null : month.atDay(30); }
    }

    private record BillRow(UUID id, int revision, boolean voided, long accrued, long payable, long paid,
                           UUID financeActor, LocalDate managerApprovedOn, PayoutAccount account) {
        Status status() {
            return billStatus(voided, paid, payable, managerApprovedOn != null, financeActor != null);
        }
    }

    static Status billStatus(boolean voided, long paid, long payable, boolean approved, boolean reviewed) {
        if (voided) return Status.VOID;
        if (paid == payable) return Status.PAID;
        if (paid > 0) return Status.PARTIALLY_PAID;
        if (approved) return Status.APPROVED;
        return reviewed ? Status.MANAGER_REVIEW : Status.FINANCE_REVIEW;
    }
}
