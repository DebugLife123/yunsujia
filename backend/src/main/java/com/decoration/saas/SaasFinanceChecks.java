package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasRevenueService.BUSINESS_ZONE;

@Service
public class SaasFinanceChecks {
    public record Report(UUID id, Instant checkedAt, String source, long issueCount, long differenceCents) {}
    public record Issue(UUID targetId, String kind, String reference, String name, LocalDate day,
                        long expectedCents, long actualCents, String reason) {}

    public record Monitor(String month, SaasSettlementService.Staffing staffing, Instant lastAutomaticAt,
                          Instant lastDailyAt, Integer missedDays, boolean monthlyChecked,
                          String batchStatus, Instant heartbeat, boolean stalled, int failedCount,
                          String message, Instant lastReportAt, long issueCount, long missingReceipts) {}

    public Monitor monitor() {
        var now = ZonedDateTime.now(BUSINESS_ZONE);
        var due = now.minusMinutes(15).toLocalDate();
        var month = YearMonth.from(now.toLocalDate().minusDays(25));
        var staffing = bills.staffing();
        return sql.queryForObject("""
                select a.started_at as automatic_at, d.checked_at as daily_at, ?::date - d.checked_on missed,
                       exists(select 1 from saas_finance_checks where source='MONTHLY' and checked_on>=?) monthly,
                       r.status, r.heartbeat, r.failed_count, r.message,
                       r.status='RUNNING' and r.heartbeat<=clock_timestamp()-interval '30 minutes' stalled,
                       c.checked_at, c.issue_count,
                       (select count(*) from saas_reseller_settlement_payments where bill_id is not null
                          and nullif(trim(receipt_file_name),'') is null) missing
                from (values(1)) anchor(n)
                left join (select started_at from saas_settlement_runs where automatic order by started_at desc limit 1) a on true
                left join (select checked_at,checked_on from saas_finance_checks where source='DAILY'
                           order by checked_on desc limit 1) d on true
                left join (select * from saas_settlement_runs where period_start=? order by started_at desc,id desc limit 1) r on true
                left join (select checked_at,issue_count from saas_finance_checks order by checked_at desc limit 1) c on true
                """, (rs,n) -> new Monitor(month.toString(), staffing, instant(rs,"automatic_at"), instant(rs,"daily_at"),
                rs.getObject("missed",Integer.class), rs.getBoolean("monthly"), rs.getString("status"),
                instant(rs,"heartbeat"), rs.getBoolean("stalled"), rs.getInt("failed_count"), rs.getString("message"),
                instant(rs,"checked_at"), rs.getLong("issue_count"), rs.getLong("missing")),
                due, month.atDay(26), month.atDay(1));
    }

    private static Instant instant(java.sql.ResultSet rs, String column) throws java.sql.SQLException {
        var value = rs.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    private final JdbcTemplate sql;
    private final TransactionTemplate tx;
    private final SaasSettlementService bills;
    private final AdminAuditLogService audit;

    public SaasFinanceChecks(JdbcTemplate sql, org.springframework.transaction.PlatformTransactionManager manager,
                             SaasSettlementService bills, AdminAuditLogService audit) {
        this.sql = sql;
        this.tx = new TransactionTemplate(manager);
        this.bills = bills;
        this.audit = audit;
    }

    // At startup and once per hour recover missed jobs. The normal monthly run is at 00:15.
    @Scheduled(cron="0 15 * * * *", zone="Asia/Shanghai")
    @Scheduled(initialDelay=60000, fixedDelay=86400000)
    public void scheduled() {
        var now = ZonedDateTime.now(BUSINESS_ZONE);
        if (!now.toLocalTime().isBefore(LocalTime.of(0,15))) runDue(now.toLocalDate());
    }

    private void runDue(LocalDate day) {
        var month = YearMonth.from(day.minusDays(25));
        try {
            snapshot("MONTHLY", null, day);
            bills.recoverMonthlyBills(month);
        } finally {
            snapshot("DAILY", null, day);
        }
    }

    public UUID manual(UUID actor) {
        bills.requireFinanceAccess(actor);
        return snapshot("MANUAL", actor, LocalDate.now(BUSINESS_ZONE));
    }

    private UUID snapshot(String source, UUID actor, LocalDate day) {
        if (actor == null) {
            var since = source.equals("MONTHLY") ? YearMonth.from(day.minusDays(25)).atDay(26) : day;
            if (Boolean.TRUE.equals(sql.queryForObject("""
                    select exists(select 1 from saas_finance_checks where checked_on between ? and ? and source=?)
                    """, Boolean.class, since, day, source))) return null;
        }
        return tx.execute(status -> {
            UUID id = UUID.randomUUID();
            int inserted = sql.update("""
                    insert into saas_finance_checks(id,checked_on,source,actor_id)
                    values(?,?,?,?) on conflict do nothing
                    """,id,day,source,actor);
            if (inserted==0) return null;
            sql.update("""
                    insert into saas_finance_check_items(check_id,target_id,kind,reference,name,event_day,expected,actual,reason)
                    select ?,target_id,kind,reference,name,event_day,expected,actual,reason from saas_finance_differences
                    """,id);
            sql.update("""
                    update saas_finance_checks set (issue_count,difference_cents)=
                    (select count(*),coalesce(sum(abs(actual-expected)),0) from saas_finance_check_items where check_id=?)
                    where id=?
                    """,id,id);
            if (actor!=null) audit.record(actor,"SAAS_FINANCE_CHECK","FINANCE_CHECK",id,"手动核对分账、提现和银行汇款");
            return id;
        });
    }

    public List<Report> reports(String month) {
        var start = SaasSettlementService.settlementMonth(month).atDay(1);
        return sql.query("""
                select * from saas_finance_checks where checked_on>=? and checked_on<? order by checked_at desc
                """,(rs,n)->new Report(rs.getObject("id",UUID.class),rs.getTimestamp("checked_at").toInstant(),
                rs.getString("source"),rs.getLong("issue_count"),rs.getLong("difference_cents")),start,start.plusMonths(1));
    }

    public List<Issue> issues(UUID id) {
        if (!Boolean.TRUE.equals(sql.queryForObject("select exists(select 1 from saas_finance_checks where id=?)",Boolean.class,id)))
            throw new BusinessApiException(HttpStatus.NOT_FOUND,"CHECK_NOT_FOUND","核对报告不存在");
        return sql.query("""
                select * from saas_finance_check_items where check_id=? order by event_day desc,kind,target_id
                """,(rs,n)->new Issue(rs.getObject("target_id",UUID.class),rs.getString("kind"),rs.getString("reference"),
                rs.getString("name"),rs.getObject("event_day",LocalDate.class),rs.getLong("expected"),rs.getLong("actual"),
                rs.getString("reason")),id);
    }
}
