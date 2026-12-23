package com.decoration.business;

import com.decoration.shared.api.ApiResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/v1/admin/dashboard")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminDashboardController {
    private final JdbcTemplate jdbc;

    public AdminDashboardController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/summary")
    public ApiResponse<DashboardSummary> summary() {
        Totals counts = jdbc.queryForObject("""
                select
                    (select count(*) from auth_users where role = 'PERSONAL_USER' and account_type = 'PERSONAL' and account_status <> 'DELETED') personal_users,
                    (select count(*) from auth_users where role = 'PERSONAL_USER' and account_status <> 'DELETED' and created_at::date = current_date) today_new_users,
                    (select count(*) from auth_users where role = 'PERSONAL_USER' and account_status <> 'DELETED' and created_at::date = current_date - 1) yesterday_new_users,
                    (select count(*) from auth_users where role = 'PERSONAL_USER' and account_status <> 'DELETED' and created_at >= date_trunc('month', current_date)) month_new_users,
                    (select count(distinct company_id) from auth_users where account_type = 'BUSINESS' and account_status <> 'DELETED') business_accounts,
                    (select count(distinct company_id) from auth_users where account_type = 'BUSINESS' and account_status <> 'DELETED' and created_at >= date_trunc('month', current_date)) month_new_business_accounts,
                    (select coalesce(sum(a.balance), 0) from personal_credit_accounts a
                        join auth_users u on u.id = a.user_id
                        where u.role = 'PERSONAL_USER' and u.account_status <> 'DELETED') credit_total,
                    (select coalesce(sum(l.delta), 0) from personal_credit_ledger l
                        join auth_users u on u.id = l.user_id
                        where u.role = 'PERSONAL_USER' and u.account_status <> 'DELETED'
                          and l.created_at >= date_trunc('month', current_date)) month_credit_delta,
                    (select count(*) from company_certifications cc
                        join auth_companies c on c.id = cc.company_id
                        where cc.status = 'APPROVED' and c.is_demo = false
                          and exists (select 1 from auth_users u where u.company_id = c.id
                                      and u.account_type = 'BUSINESS' and u.account_status <> 'DELETED')) certified_companies,
                    (select count(*) from company_certifications cc
                        join auth_companies c on c.id = cc.company_id
                        where cc.status = 'PENDING' and c.is_demo = false
                          and exists (select 1 from auth_users u where u.company_id = c.id
                                      and u.account_type = 'BUSINESS' and u.account_status <> 'DELETED')) pending_certifications,
                    (select count(*) from company_certifications cc
                        join auth_companies c on c.id = cc.company_id
                        where cc.status = 'APPROVED' and c.is_demo = true
                          and exists (select 1 from auth_users u where u.company_id = c.id
                                      and u.account_type = 'BUSINESS' and u.account_status <> 'DELETED')) demo_certified_companies
                """, (rs, row) -> new Totals(rs.getLong("personal_users"), rs.getLong("today_new_users"),
                rs.getLong("yesterday_new_users"), rs.getLong("month_new_users"),
                rs.getLong("business_accounts"), rs.getLong("month_new_business_accounts"),
                rs.getLong("credit_total"), rs.getLong("month_credit_delta"), rs.getLong("certified_companies"),
                rs.getLong("pending_certifications"), rs.getLong("demo_certified_companies")));
        List<TrendPoint> trend = jdbc.query("""
                with days as (
                    select generate_series(current_date - interval '6 days', current_date, interval '1 day')::date as event_date
                ),
                registered as (
                    select created_at::date event_date, count(*) total
                    from auth_users
                    where account_status <> 'DELETED'
                      and created_at >= current_date - interval '6 days'
                    group by created_at::date
                ),
                certifications as (
                    select cc.submitted_at::date event_date, count(*) total
                    from company_certifications cc
                    join auth_companies c on c.id = cc.company_id
                    where c.is_demo = false
                      and cc.submitted_at >= current_date - interval '6 days'
                      and exists (select 1 from auth_users u where u.company_id = c.id
                                  and u.account_type = 'BUSINESS' and u.account_status <> 'DELETED')
                    group by cc.submitted_at::date
                ),
                materials as (
                    select m.created_at::date event_date, count(*) total
                    from material_quotes m
                    join auth_companies c on c.id = m.company_id
                    where m.review_status <> 'DRAFT' and c.is_demo = false
                      and m.created_at >= current_date - interval '6 days'
                      and exists (select 1 from auth_users u where u.company_id = c.id
                                  and u.account_type = 'BUSINESS' and u.account_status <> 'DELETED')
                    group by m.created_at::date
                ),
                inspirations as (
                    select s.created_at::date event_date, count(*) total
                    from inspiration_submissions s
                    where s.status <> 'DRAFT'
                      and s.created_at >= current_date - interval '6 days'
                    group by s.created_at::date
                )
                select d.event_date,
                       coalesce(r.total, 0) registered_users,
                       coalesce(c.total, 0) certification_applications,
                       coalesce(m.total, 0) material_listings,
                       coalesce(i.total, 0) inspiration_submissions
                from days d
                left join registered r on r.event_date = d.event_date
                left join certifications c on c.event_date = d.event_date
                left join materials m on m.event_date = d.event_date
                left join inspirations i on i.event_date = d.event_date
                order by d.event_date
                """, (rs, row) -> new TrendPoint(rs.getObject("event_date", LocalDate.class),
                rs.getLong("registered_users"), rs.getLong("certification_applications"),
                rs.getLong("material_listings"), rs.getLong("inspiration_submissions")));
        ChangeRates monthOverMonth = new ChangeRates(
                percentChange(counts.personalUsers(), counts.personalUsers() - counts.monthNewUsers()),
                percentChange(counts.businessAccounts(), counts.businessAccounts() - counts.monthNewBusinessAccounts()),
                percentChange(counts.creditTotal(), counts.creditTotal() - counts.monthCreditDelta()), null);
        ChangeRates dayOverDay = new ChangeRates(null, null, null,
                percentChange(counts.todayNewUsers(), counts.yesterdayNewUsers()));
        return ApiResponse.success(new DashboardSummary(counts.personalUsers(), counts.businessAccounts(),
                counts.certifiedCompanies(), counts.pendingCertifications(), counts.demoCertifiedCompanies(),
                counts.todayNewUsers(), counts.creditTotal(), monthOverMonth, dayOverDay, trend));
    }

    private static Double percentChange(long current, long baseline) {
        if (baseline <= 0) return null;
        return (double) Math.round((current - (double) baseline) * 1000.0 / baseline) / 10.0;
    }

    public record DashboardSummary(long personalUsers, long businessAccounts, long certifiedCompanies,
                                   long pendingCertifications, long demoCertifiedCompanies, long todayNewUsers,
                                   long creditTotal, ChangeRates monthOverMonth, ChangeRates dayOverDay,
                                   List<TrendPoint> trend) { }

    public record ChangeRates(Double personalUsers, Double businessAccounts, Double creditTotal,
                              Double todayNewUsers) { }

    private record Totals(long personalUsers, long todayNewUsers, long yesterdayNewUsers, long monthNewUsers,
                          long businessAccounts, long monthNewBusinessAccounts, long creditTotal, long monthCreditDelta,
                          long certifiedCompanies, long pendingCertifications, long demoCertifiedCompanies) { }

    public record TrendPoint(LocalDate date, long registeredUsers, long certificationApplications,
                             long materialListings, long inspirationSubmissions) { }
}
