package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@Service
public class ResellerOperationsService {
    private final NamedParameterJdbcTemplate sql;

    private final AdminAuditLogService audit;

    public ResellerOperationsService(NamedParameterJdbcTemplate sql, AdminAuditLogService audit) {
        this.sql = sql;
        this.audit = audit;
    }

    public record Performance(UUID resellerId, String name, String code, String level, String status,
                              long registrations, long certified, long payingCompanies,
                              long rechargeCents, long earningsCents, Target target) {}

    public record Target(@Positive Integer registrations, @Positive Integer certified,
                         @Positive Integer payingCompanies, @NotNull @PositiveOrZero Integer revision) {}

    @Transactional
    public Target saveTarget(UUID actor, UUID reseller, String month, Target target) {
        var start = SaasRevenueService.period(month).atDay(1);
        var params = new MapSqlParameterSource("reseller", reseller).addValue("start", start)
                .addValue("signups", target.registrations()).addValue("certified", target.certified())
                .addValue("paying", target.payingCompanies()).addValue("revision", target.revision())
                .addValue("actor", actor);
        if (sql.queryForList("select id from reseller_partners where id=:reseller for update", params).isEmpty()) {
            throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "代理不存在");
        }
        int changed = target.revision() == 0 ? sql.update("""
                insert into reseller_monthly_targets(reseller_id, period_start, registrations, certified,
                    paying_companies, revision, updated_by)
                values (:reseller,:start,:signups,:certified,:paying,1,:actor)
                on conflict do nothing
                """, params) : sql.update("""
                update reseller_monthly_targets set registrations=:signups, certified=:certified,
                    paying_companies=:paying, revision=revision+1, updated_by=:actor, updated_at=statement_timestamp()
                where reseller_id=:reseller and period_start=:start and revision=:revision
                """, params);
        if (changed != 1) throw new BusinessApiException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "目标已被其他管理员更新，请刷新后再修改");
        audit.record(actor, "RESELLER_MONTHLY_TARGET", "RESELLER", reseller,
                "%s 月目标 · 注册 %s / 认证 %s / 付费 %s".formatted(month, target.registrations(),
                        target.certified(), target.payingCompanies()).replace("null", "未设置"));
        return new Target(target.registrations(), target.certified(), target.payingCompanies(), target.revision()+1);
    }

    public Performance performance(UUID reseller, String month) {
        return ranking(month, "", "", reseller).stream().findFirst().orElseThrow(
                () -> new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "代理不存在"));
    }

    private MapSqlParameterSource region(String province, String city) {
        var params = new MapSqlParameterSource("province", province).addValue("city", city);
        if (!province.isEmpty() || !city.isEmpty()) {
            var valid = sql.queryForObject("""
                    select exists(select 1 from saas_regions p where p.code=:province and p.parent_code is null
                        and (:city='' or exists(select 1 from saas_regions c where c.parent_code=p.code and c.code=:city)))
                    """, params, Boolean.class);
            if (!Boolean.TRUE.equals(valid)) throw new BusinessApiException(HttpStatus.BAD_REQUEST,
                    "INVALID_REGION", "请选择有效的省市组合");
        }
        return params;
    }

    // Count referrals by source. Money belongs to the recipients recorded at allocation, even after a handover.
    public List<Performance> ranking(String month, String province, String city) {
        return ranking(month, province, city, null);
    }

    private List<Performance> ranking(String month, String province, String city, UUID owner) {
        var start = SaasRevenueService.period(month).atDay(1);
        var params = region(province, city).addValue("start", start).addValue("end", start.plusMonths(1)).addValue("owner", owner);
        return sql.query("""
                with cash as (
                    select o.company_id, r.order_id, false recharge, r.amount_cents,
                           s.province, s.city, s.province_reseller_id, s.city_reseller_id,
                           s.province_share_cents, s.city_share_cents
                    from saas_order_receipts r join saas_orders o on o.id=r.order_id
                    left join saas_order_revenue_shares s on s.order_id=r.order_id
                    where r.received_on>=:start and r.received_on<:end and o.payment_channel<>'SANDBOX'
                      and (cast(:owner as uuid) is null or :owner in (s.province_reseller_id,s.city_reseller_id)
                           or exists(select 1 from saas_company_referrals f where f.company_id=o.company_id and f.promoter_id=:owner))
                    union all
                    select o.company_id, o.id, true, o.amount_cents, s.province, s.city,
                           s.province_reseller_id, s.city_reseller_id, s.province_share_cents, s.city_share_cents
                    from credit_recharge_orders o left join credit_recharge_revenue_shares s on s.order_id=o.id
                    where o.status='PAID' and o.payment_channel is distinct from 'SANDBOX'
                      and (cast(:owner as uuid) is null or :owner in (s.province_reseller_id,s.city_reseller_id)
                           or exists(select 1 from saas_company_referrals f where f.company_id=o.company_id and f.promoter_id=:owner))
                      and o.paid_at >= (cast(:start as timestamp) at time zone 'Asia/Shanghai')
                      and o.paid_at < (cast(:end as timestamp) at time zone 'Asia/Shanghai')
                ), referrals as (
                    select r.promoter_id, count(*) filter(where r.registered_at >=
                               (cast(:start as timestamp) at time zone 'Asia/Shanghai')) registrations,
                           count(*) filter(where cert.status='APPROVED' and cert.reviewed_at >=
                               (cast(:start as timestamp) at time zone 'Asia/Shanghai') and cert.reviewed_at <
                               (cast(:end as timestamp) at time zone 'Asia/Shanghai')) certified,
                           count(p.company_id) paying
                    from saas_company_referrals r join auth_companies c on c.id=r.company_id and not c.is_demo
                    left join company_certifications cert on cert.company_id=c.id
                    left join (select distinct company_id from cash where company_id is not null) p on p.company_id=c.id
                    where (cast(:owner as uuid) is null or r.promoter_id=:owner) and r.registered_at < (cast(:end as timestamp) at time zone 'Asia/Shanghai')
                      and (:province='' or c.registered_province_code=:province)
                      and (:city='' or c.registered_city_code=:city)
                    group by r.promoter_id
                ), earnings as (
                    select recipient.id, sum(recipient.share) earned,
                           sum(o.amount_cents) filter(where o.recharge) recharged
                    from cash o
                    cross join lateral (
                        select id, sum(amount) share
                        from (values (o.province_reseller_id, o.province_share_cents),
                                     (o.city_reseller_id, o.city_share_cents)) parts(id,amount)
                        where id is not null group by id
                    ) recipient
                    where (:province='' or saas_province_code(o.province)=:province)
                      and (:city='' or saas_city_code(:province,o.city)=:city)
                    group by recipient.id
                ), contracts as (
                    select reseller_id, bool_or(receives_province_share) provincial, bool_or(city is not null) municipal,
                           bool_or((:province='' or province_code=:province)
                               and (:city='' or city_code=:city or city is null)) in_scope
                    from reseller_territories
                    where effective_from < :end and (effective_until is null or effective_until >= :start)
                    group by reseller_id
                )
                select a.id,a.name,a.code,
                    case when t.provincial and t.municipal then 'PROVINCE_WITH_CITY'
                         when t.provincial then 'PROVINCE' when t.municipal then 'CITY' else 'UNASSIGNED' end,
                    a.status, coalesce(r.registrations,0), coalesce(r.certified,0), coalesce(r.paying,0),
                    coalesce(e.recharged,0), coalesce(e.earned,0),
                    g.registrations,g.certified,g.paying_companies,coalesce(g.revision,0)
                from reseller_partners a left join contracts t on t.reseller_id=a.id
                left join referrals r on r.promoter_id=a.id left join earnings e on e.id=a.id
                left join reseller_monthly_targets g on g.reseller_id=a.id and g.period_start=:start and :province=''
                where (cast(:owner as uuid) is not null and a.id=:owner)
                   or (cast(:owner as uuid) is null and (t.in_scope or e.id is not null or r.registrations>0
                       or r.certified>0 or r.paying>0 or g.reseller_id is not null))

                order by coalesce(e.earned,0) desc, a.code
                """, params, (rs, row) -> new Performance(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                rs.getString(4), rs.getString(5), rs.getLong(6), rs.getLong(7), rs.getLong(8), rs.getLong(9), rs.getLong(10),
                new Target(rs.getObject(11,Integer.class), rs.getObject(12,Integer.class),
                        rs.getObject(13,Integer.class), rs.getInt(14))));
    }

    public record TrendMonth(String month, int due, int renewed, int lost, int upcoming,
                             int newSubscriptions, int reactivated, int registrations, int payingCompanies) {}
    public record Trends(String scope, boolean dualRole, LocalDate trackedFrom, LocalDate asOf, List<TrendMonth> months) {}

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Trends trends(String month, String province, String city, UUID partner, boolean own) {
        var last=SaasRevenueService.period(month);
        var params=region(province,city).addValue("partner",partner)
                .addValue("first",last.minusMonths(23).atDay(1)).addValue("end",last.plusMonths(1).atDay(1));
        var scope="HQ";
        boolean dual=false;
        if (partner!=null) {
            var roles=sql.queryForObject("""
                    select exists(select 1 from saas_current_territories where reseller_id=:partner
                        and city is null and receives_province_share),
                        exists(select 1 from saas_service_cities where reseller_id=:partner)
                    """,params,(rs,i)->new boolean[]{rs.getBoolean(1),rs.getBoolean(2)});
            dual=roles[0] && roles[1];
            scope=roles[0] && !own ? "PROVINCE" : roles[1] ? "CITY" : "NONE";
        }
        var dates=sql.queryForObject("""
                select (started_at at time zone 'Asia/Shanghai')::date,
                       (now() at time zone 'Asia/Shanghai')::date from saas_term_tracking
                """, params,(rs,i)->new LocalDate[]{rs.getObject(1,LocalDate.class),rs.getObject(2,LocalDate.class)});
        if ("NONE".equals(scope)) return new Trends(scope,false,dates[0],dates[1],List.of());
        var access=switch(scope) {
            case "HQ" -> "true";
            case "PROVINCE" -> """
                    exists(select 1 from saas_current_territories t where t.reseller_id=:partner
                        and t.city is null and t.receives_province_share and t.province_code=c.registered_province_code)
                    """;
            case "CITY" -> """
                    exists(select 1 from saas_service_companies a where a.reseller_id=:partner and a.company_id=c.id)
                    """;
            default -> throw new IllegalStateException("Unknown reseller scope");
        };
        var rows=sql.query(TRENDS.replace("/*scope*/",access),params,(rs,i)->new TrendMonth(
                rs.getString("month"),rs.getInt("due"),rs.getInt("renewed"),rs.getInt("lost"),
                rs.getInt("upcoming"),rs.getInt("new_subscriptions"),rs.getInt("reactivated"),
                rs.getInt("registrations"),rs.getInt("paying")));
        return new Trends(scope,dual,dates[0],dates[1],rows);
    }

    // Operate on today's service portfolio, never on promoters or financial beneficiaries.
    // Compute neighbours before filtering the dates so a prepayment cannot disappear at a month boundary.
    private static final String TRENDS="""
            with portfolio as (
                select c.id,c.created_at from auth_companies c
                where not c.is_demo and (:province='' or c.registered_province_code=:province)
                  and (:city='' or c.registered_city_code=:city) and (/*scope*/)
            ), bounds as (
                select cast(:first as timestamp) at time zone 'Asia/Shanghai' lo,
                       cast(:end as timestamp) at time zone 'Asia/Shanghai' hi
            ), terms as (
                select s.company_id,t.activated_at,t.expires_at,t.order_id,
                       lag(t.expires_at) over w prior_expiry,lead(t.activated_at) over w next_activation
                from portfolio c join company_subscriptions s on s.company_id=c.id
                join saas_subscription_terms t on t.subscription_id=s.id
                window w as (partition by s.company_id order by t.expires_at,t.id)
            ), elapsed as (
                select distinct on (company_id,m) company_id,
                       date_trunc('month',expires_at at time zone 'Asia/Shanghai') m,
                       coalesce(next_activation<=expires_at,false) renewed
                from terms,bounds where expires_at>=lo and expires_at<hi and expires_at<=now()
                  and (order_id is not null or expires_at>=(select started_at from saas_term_tracking))
                order by company_id,m,expires_at desc
            ), outcomes as (
                select m,count(*) due,count(*) filter(where renewed) renewed,count(*) filter(where not renewed) lost
                from elapsed group by m
            ), future as (
                select date_trunc('month',expires_at at time zone 'Asia/Shanghai') m,count(distinct company_id) upcoming
                from terms,bounds where expires_at>now() and expires_at>=lo and expires_at<hi and next_activation is null
                group by 1
            ), starts as (
                select date_trunc('month',activated_at at time zone 'Asia/Shanghai') m,
                    count(distinct company_id) filter(where prior_expiry is null) new_subscriptions,
                    count(distinct company_id) filter(where prior_expiry<activated_at) reactivated
                from terms,bounds where activated_at>=lo and activated_at<hi and activated_at<=now() group by 1
            ), signups as (
                select date_trunc('month',created_at at time zone 'Asia/Shanghai') m,count(*) registrations
                from portfolio,bounds where created_at>=lo and created_at<hi and created_at<=now() group by 1
            ), receipts as (
                select o.company_id,date_trunc('month',r.received_on::timestamp) m
                from saas_order_receipts r join saas_orders o on o.id=r.order_id join portfolio c on c.id=o.company_id
                where o.payment_channel<>'SANDBOX' and r.received_on>=:first and r.received_on<:end
                  and r.received_on<=(now() at time zone 'Asia/Shanghai')::date
                union
                select o.company_id,date_trunc('month',o.paid_at at time zone 'Asia/Shanghai')
                from credit_recharge_orders o join portfolio c on c.id=o.company_id cross join bounds
                where o.status='PAID' and o.payment_channel is distinct from 'SANDBOX'
                  and o.paid_at>=lo and o.paid_at<hi and o.paid_at<=now()
            ), payments as (
                select m,count(*) paying from receipts group by m
            )
            select to_char(m,'YYYY-MM') as month,due,renewed,lost,upcoming,new_subscriptions,
                   reactivated,registrations,paying
            from generate_series(cast(:first as timestamp),cast(:end as timestamp)-interval '1 month',interval '1 month') months(m)
            left join outcomes using(m) left join future using(m) left join starts using(m)
            left join signups using(m) left join payments using(m)
            order by m desc
            """;

    public enum Risk { ALL, EXPIRED, EXPIRING, STALE, OVERDUE, UNASSIGNED }
    public record Warning(UUID companyId, String companyName, String province, String city, UUID resellerId,
                          String resellerName, String resellerCode, String plan, Instant expiresAt, String subscription,
                          LocalDate lastFollowUp, LocalDate nextContact, boolean stale, boolean overdue) {}
    public record Alerts(List<Warning> items, int total, int expired, int expiring, int stale, int overdue, int unassigned) {}

    private static final String WARNINGS = """
            with service as (
                select c.id company_id,c.name company_name,c.registered_province province,c.registered_city city,
                       a.reseller_id,p.name reseller_name,p.code reseller_code,plan.name plan,s.expires_at,
                       case when s.status='EXPIRED' or (s.status in ('ACTIVE','TRIALING','PAST_DUE','GRACE_PERIOD')
                                      and s.expires_at<=now()) then 'EXPIRED'
                            when s.status in ('PAST_DUE','GRACE_PERIOD') then 'DUE'
                            when s.status in ('ACTIVE','TRIALING') and s.expires_at<=now()+interval '30 days'
                                then 'EXPIRING' else s.status end subscription,
                       (f.created_at at time zone 'Asia/Shanghai')::date last_follow_up, f.next_contact_on,
                       a.reseller_id is not null and coalesce(f.created_at,a.assigned_at)<=now()-interval '30 days' stale,
                       coalesce(f.next_contact_on < (now() at time zone 'Asia/Shanghai')::date,false) overdue
                from auth_companies c
                left join saas_service_companies a on a.company_id=c.id
                left join reseller_partners p on p.id=a.reseller_id
                left join company_subscriptions s on s.company_id=c.id
                left join saas_plans plan on plan.id=s.plan_id
                left join lateral (
                    select created_at,next_contact_on from reseller_company_follow_ups f
                    where f.company_id=c.id and f.reseller_id=a.reseller_id and f.created_at>=a.assigned_at
                    order by sequence_number desc limit 1
                ) f on true
                where not c.is_demo and (:province='' or c.registered_province_code=:province)
                  and (:city='' or c.registered_city_code=:city)
                  and (cast(:agent as uuid) is null or a.reseller_id=:agent)
                  and (:q='' or strpos(lower(concat_ws(' ',c.name,p.name,p.code)),lower(:q))>0)
            ), alerts as (
                select * from service where subscription in ('EXPIRED','EXPIRING','DUE') or stale or overdue
            )
            """;

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Alerts alerts(String province, String city, UUID agent, String q, Risk risk, int page) {
        if (page < 1 || q.length() > 100) throw new BusinessApiException(HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST", "请检查页码或搜索词长度");
        var params = region(province, city).addValue("agent", agent).addValue("q", q.strip())
                .addValue("offset", (page - 1L) * 20);
        var counts = sql.queryForObject(WARNINGS + """
                select count(*), count(*) filter(where subscription in ('EXPIRED','DUE')),
                    count(*) filter(where subscription='EXPIRING'), count(*) filter(where stale),
                    count(*) filter(where overdue), count(*) filter(where reseller_id is null)
                from alerts
                """, params, (rs, row) -> new int[]{rs.getInt(1),rs.getInt(2),rs.getInt(3),rs.getInt(4),rs.getInt(5),rs.getInt(6)});
        String condition = switch (risk) {
            case ALL -> "true";
            case EXPIRED -> "subscription in ('EXPIRED','DUE')";
            case EXPIRING -> "subscription='EXPIRING'";
            case STALE -> "stale";
            case OVERDUE -> "overdue";
            case UNASSIGNED -> "reseller_id is null";
        };
        var items = sql.query(WARNINGS + "select * from alerts where " + condition + """
                 order by case when subscription in ('EXPIRED','DUE') then 0 when overdue then 1
                               when subscription='EXPIRING' then 2 else 3 end,
                          next_contact_on nulls last, expires_at nulls last, company_id limit 20 offset :offset
                """, params, (rs,row) -> {
            var expiry = rs.getTimestamp("expires_at");
            return new Warning(rs.getObject("company_id",UUID.class),rs.getString("company_name"),
                    rs.getString("province"),rs.getString("city"),rs.getObject("reseller_id",UUID.class),
                    rs.getString("reseller_name"),rs.getString("reseller_code"),rs.getString("plan"),
                    expiry == null ? null : expiry.toInstant(),rs.getString("subscription"),
                    rs.getObject("last_follow_up",LocalDate.class),rs.getObject("next_contact_on",LocalDate.class),
                    rs.getBoolean("stale"),rs.getBoolean("overdue"));
        });
        return new Alerts(items,counts[0],counts[1],counts[2],counts[3],counts[4],counts[5]);
    }
}
