package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.DataClassRowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

@Service
public class CityManagementService {
    private final NamedParameterJdbcTemplate db;
    private final SaasRevenueService revenue;
    private final AdminAuditLogService audit;

    public CityManagementService(NamedParameterJdbcTemplate db, SaasRevenueService revenue, AdminAuditLogService audit) {
        this.db = db;
        this.revenue = revenue;
        this.audit = audit;
    }

    public enum Kind { REMINDER, NOTE, PROPOSAL }
    public enum Decision { ACCEPT, DECLINE, FEEDBACK }
    public record Create(@NotNull UUID contract, @NotNull Kind kind, @NotBlank @Size(max=600) String body) {}
    public record Reply(@NotNull Decision decision, @NotBlank @Size(max=600) String body) {}
    public record City(String province, String city, String cityCode, UUID contract, String agent, String code,
                       boolean own, LocalDate effectiveFrom, LocalDate effectiveUntil, int services,
                       int leads, int converted, int overdue, int registrations, int certified, int paying, int firstPaying, long cashCents,
                       Integer registrationGoal, Integer certificationGoal, Integer payingGoal, boolean multipleCities,
                       boolean quietLeads, boolean quietRegistrations, boolean expiring) {}
    public record Entry(UUID id, String province, String city, String cityCode, String sender, String recipient,
                        String kind, String body, Instant createdAt, String decision, String reply, Instant repliedAt,
                        boolean incoming, boolean current) {}
    public record Board(YearMonth month, LocalDate today, List<City> cities, List<Entry> entries) {}

    // Promotion, service ownership and lead conversion are independent. Aggregate each before joining.
    private static final String CITIES = """
            with scope as (
                select * from saas_city_management_scope where province_id=:partner
            ), leads as (
                select l.city_code,l.reseller_id,
                       count(*) filter(where l.created_at>=:start) added,
                       count(*) filter(where l.created_at>=:start and l.progress='PAID') converted,
                       count(*) filter(where l.next_on<:today) overdue,
                       count(*) filter(where l.created_at>=:week) recent
                from saas_lead_progress l join scope s on s.city_code=l.city_code and s.city_id=l.reseller_id
                group by l.city_code,l.reseller_id
            ), businesses as (
                select c.id, s.city_code, s.city_id, f.registered_at, cert.status, cert.reviewed_at
                from scope s join saas_company_referrals f on f.promoter_id=s.city_id
                join auth_companies c on c.id=f.company_id and c.registered_city_code=s.city_code and not c.is_demo
                left join company_certifications cert on cert.company_id=c.id
            ), payments as (
                select o.company_id,r.amount_cents from saas_order_receipts r join saas_orders o on o.id=r.order_id
                join businesses b on b.id=o.company_id
                where r.received_on between :first and :today and o.payment_channel<>'SANDBOX'
                union all
                select o.company_id,o.amount_cents from credit_recharge_orders o join businesses b on b.id=o.company_id
                where o.status='PAID' and o.paid_at>=:start and o.paid_at<=now() and o.payment_channel is distinct from 'SANDBOX'
            ), referrals as (
                select b.city_code, count(*) filter(where b.registered_at>=:start) registrations,
                       count(*) filter(where b.registered_at>=:fortnight) recent,
                       count(*) filter(where b.status='APPROVED' and b.reviewed_at>=:start) certified,
                       count(p.company_id) paying, sum(p.amount) cash,
                       count(p.company_id) filter(where not exists (
                           select 1 from saas_orders o join saas_order_receipts r on r.order_id=o.id
                           where o.company_id=p.company_id and o.payment_channel<>'SANDBOX' and r.received_on<:first
                       ) and not exists (
                           select 1 from credit_recharge_orders o where o.company_id=p.company_id and o.status='PAID'
                           and o.payment_channel is distinct from 'SANDBOX' and o.paid_at<:start
                       )) first_paying
                from businesses b left join (select company_id, sum(amount_cents) amount from payments group by company_id) p
                  on p.company_id=b.id group by b.city_code
            ), services as (
                select s.city_code,count(*) total from scope s join saas_service_companies a on a.reseller_id=s.city_id
                join auth_companies c on c.id=a.company_id and c.registered_city_code=s.city_code and not c.is_demo
                group by s.city_code
            )
            select s.province,s.city,s.city_code,s.city_contract contract,a.name agent,a.code,
                   coalesce(a.id=:partner,false) own,s.effective_from,s.effective_until,coalesce(v.total,0) services,
                   coalesce(l.added,0) leads,coalesce(l.converted,0) converted,coalesce(l.overdue,0) overdue,
                   coalesce(r.registrations,0) registrations,coalesce(r.certified,0) certified,coalesce(r.paying,0) paying,
                   coalesce(r.first_paying,0) first_paying,coalesce(r.cash,0) cash_cents,g.registrations registration_goal,g.certified certification_goal,
                   g.paying_companies paying_goal,
                   exists(select 1 from saas_current_territories t where t.reseller_id=a.id
                          and t.city_code<>s.city_code) multiple_cities,
                   coalesce(s.effective_from<=:weekDay and coalesce(l.recent,0)=0,false) quiet_leads,
                   coalesce(s.effective_from<=:registrationDay and coalesce(r.recent,0)=0,false) quiet_registrations,
                   coalesce(s.effective_until<=:expiry,false) expiring
            from scope s left join reseller_partners a on a.id=s.city_id
            left join leads l on l.city_code=s.city_code left join referrals r on r.city_code=s.city_code
            left join services v on v.city_code=s.city_code
            left join reseller_monthly_targets g on g.reseller_id=a.id and g.period_start=:first
            order by s.city_id is null, s.city_code
            """;

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Board board(UUID user) {
        var partner = revenue.activeResellerId(user);
        var today = LocalDate.now(SaasRevenueService.BUSINESS_ZONE);
        var first = today.withDayOfMonth(1);
        var week = today.minusDays(6);
        var registrationDay = today.minusDays(14);
        var p = new MapSqlParameterSource("partner",partner).addValue("today",today).addValue("first",first)
                .addValue("weekDay",week).addValue("registrationDay",registrationDay).addValue("expiry",today.plusDays(30))
                .addValue("start",midnight(first)).addValue("week",midnight(week)).addValue("fortnight",midnight(registrationDay));
        return new Board(YearMonth.from(today),today,db.query(CITIES,p,DataClassRowMapper.newInstance(City.class)),
                entries(partner));
    }

    private static java.time.OffsetDateTime midnight(LocalDate day) {
        return day.atStartOfDay(SaasRevenueService.BUSINESS_ZONE).toOffsetDateTime();
    }

    public List<Entry> proposals() { return entries(null); }

    private List<Entry> entries(UUID partner) {
        return db.query("""
                select m.id, p.name province, c.name city, m.city_code, a.name sender, b.name recipient,
                       m.kind,m.body,m.created_at,m.decision,m.reply,m.replied_at,
                       coalesce(m.city_id=:partner and m.kind='REMINDER',false) incoming, v.id is not null as current
                from saas_city_management m join saas_regions c on c.code=m.city_code
                join saas_regions p on p.code=c.parent_code
                join reseller_partners a on a.id=m.province_id join reseller_partners b on b.id=m.city_id
                left join saas_current_city_management v on v.id=m.id
                where (:admin and m.kind='PROPOSAL') or (v.id is not null and
                    (m.province_id=:partner or (m.city_id=:partner and m.kind='REMINDER')))
                order by m.decision is null and m.kind<>'NOTE' desc,m.created_at desc
                """,new MapSqlParameterSource("partner",partner).addValue("admin",partner==null),
                DataClassRowMapper.newInstance(Entry.class));
    }

    @Transactional
    public UUID create(UUID user, Create request) {
        var partner = revenue.activeResellerId(user);
        var ids = db.queryForList("""
                insert into saas_city_management(province_id,city_id,city_code,province_contract,city_contract,
                                                 kind,body,created_by)
                select province_id,city_id,city_code,province_contract,city_contract,:kind,:body,:actor
                from saas_city_management_scope
                where province_id=:partner and city_contract=:contract and (city_id<>province_id or :kind='NOTE')
                returning id
                """,new MapSqlParameterSource("actor",user).addValue("kind",request.kind().name())
                .addValue("body",request.body().strip()).addValue("partner",partner)
                .addValue("contract",request.contract()),UUID.class);
        if (ids.isEmpty()) throw unavailable();
        return ids.getFirst();
    }

    @Transactional
    public UUID feedback(UUID user, UUID id, Reply reply) {
        if (reply.decision()!=Decision.FEEDBACK) throw unavailable();
        return respond(id,user,revenue.activeResellerId(user),reply);
    }

    @Transactional
    public UUID review(UUID actor, UUID id, Reply reply) {
        if (reply.decision()==Decision.FEEDBACK) throw unavailable();
        var result = respond(id,actor,null,reply);
        audit.record(actor,"SAAS_CITY_PROPOSAL_REVIEW","CITY_PROPOSAL",id,
                reply.decision()==Decision.ACCEPT ? "采纳市代调整建议" : "不采纳市代调整建议");
        return result;
    }

    private UUID respond(UUID id, UUID actor, UUID partner, Reply reply) {
        var updated = db.update("""
                update saas_city_management m set decision=:decision,reply=:reply,replied_by=:actor,replied_at=statement_timestamp()
                where m.id=:id and m.decision is null and (
                    (m.kind='PROPOSAL' and :admin and (:decision='DECLINE' or exists(
                        select 1 from saas_current_city_management v where v.id=m.id)))
                    or (m.kind='REMINDER' and m.city_id=:partner and exists(
                        select 1 from saas_current_city_management v where v.id=m.id)))
                """,new MapSqlParameterSource("id",id).addValue("actor",actor).addValue("partner",partner)
                .addValue("admin",partner==null).addValue("decision",reply.decision().name())
                .addValue("reply",reply.body().strip()));
        if (updated!=1) throw unavailable();
        return id;
    }

    private static BusinessApiException unavailable() {
        return new BusinessApiException(HttpStatus.CONFLICT,"CITY_MANAGEMENT_UNAVAILABLE",
                "当前辖区或办理状态不允许此操作，请刷新后核对");
    }
}
