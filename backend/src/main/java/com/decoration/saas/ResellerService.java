package com.decoration.saas;

import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.decoration.business.AdminAuditLogService;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.nio.charset.StandardCharsets;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import static com.decoration.saas.ResellerDtos.*;

@Service
public class ResellerService {
    private static final String GENERATION_PERIOD_JOIN = """
            cross join lateral (
                select case when s.trial_ends_at is not null then s.started_at else
                    date_bin(interval '30 days',
                        greatest(s.started_at, least(statement_timestamp(), s.expires_at - interval '1 microsecond')),
                        s.started_at)
                end as starts_at
            ) period
            """;
    private static final int FOLLOW_UP_PAGE_SIZE = 20;
    private static final String PARTNER_LEVEL_JOIN = """
            cross join lateral (
                select case
                    when bool_or(receives_province_share) and bool_or(city is not null) then 'PROVINCE_WITH_CITY'
                    when bool_or(receives_province_share) then 'PROVINCE'
                    when count(*) > 0 then 'CITY'
                    when exists (
                        select 1 from reseller_territories future
                        where future.reseller_id = p.id and future.effective_from > (now() at time zone 'Asia/Shanghai')::date
                    ) then 'PENDING'
                    else 'UNASSIGNED'
                end as level
                from reseller_territories
                where reseller_id = p.id and effective_from <= (now() at time zone 'Asia/Shanghai')::date
                    and (effective_until is null or effective_until >= (now() at time zone 'Asia/Shanghai')::date)
            ) territory
            """;
    private static final String PARTNER_SUMMARY = """
            select p.id, p.code, p.name, p.contact_name, p.contact_info, p.status, u.email as login_email,
                   p.created_at, p.updated_at, territory.level,
                   (select count(*) from saas_service_companies a where a.reseller_id=p.id) as company_count
            from reseller_partners p left join auth_users u on u.id = p.owner_user_id
            """ + PARTNER_LEVEL_JOIN;

    private final JdbcTemplate jdbc;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();
    private final AdminAuditLogService audit;

    private final SaasRevenueService revenue;

    public ResellerService(JdbcTemplate jdbc, AdminAuditLogService audit, SaasRevenueService revenue) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.revenue = revenue;
    }

    public List<ResellerPartner> list() {
        return jdbc.query(PARTNER_SUMMARY + "order by p.created_at desc, p.id", ResellerService::mapPartner);
    }

    private static ResellerPartner mapPartner(ResultSet rs, int row) throws SQLException {
        return new ResellerPartner(rs.getObject("id", UUID.class), rs.getString("code"),
                rs.getString("name"), rs.getString("contact_name"), rs.getString("contact_info"), rs.getString("status"),
                rs.getString("login_email"), rs.getLong("company_count"), rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(), ResellerLevel.valueOf(rs.getString("level")));
    }

    public List<AdminAssignableCompany> listAssignableCompanies() {
        return jdbc.query("""
                select id, name
                from auth_companies
                order by lower(name), id
                """, (rs, row) -> new AdminAssignableCompany(
                rs.getObject("id", UUID.class), rs.getString("name")));
    }

    public List<AdminAssignableCompany> listAssignedCompanies(UUID resellerId) {
        ensureReseller(resellerId);
        return jdbc.query("""
                select c.id, c.name
                from auth_companies c
                join saas_service_companies link on link.company_id = c.id
                where link.reseller_id = ?
                order by lower(c.name), c.id
                """, (rs, row) -> new AdminAssignableCompany(
                rs.getObject("id", UUID.class), rs.getString("name")), resellerId);
    }

    @Transactional
    public ResellerPartner create(UUID actorId, CreateResellerRequest request) {
        if (request.initialPassword().getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "初始密码不能超过 72 个 UTF-8 字节");
        }
        var id = UUID.randomUUID();
        var userId = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        try {
            jdbc.update("""
                    insert into auth_users(id, email, password_hash, display_name, account_type, company_id, role, created_at)
                    values (?, lower(trim(?)), ?, ?, 'PERSONAL', null, 'RESELLER_ADMIN', ?)
                    """, userId, request.loginEmail(), passwordEncoder.encode(request.initialPassword()),
                    request.contactName() == null || request.contactName().isBlank() ? request.name().trim() : request.contactName().trim(), now);
            jdbc.update("""
                    insert into reseller_partners(id, code, name, contact_name, contact_info, owner_user_id, created_at, updated_at)
                    values (?, ?, ?, ?, ?, ?, ?, ?)
                    """, id, request.code().trim(), request.name().trim(), clean(request.contactName()),
                    clean(request.contactInfo()), userId, now, now);
        } catch (org.springframework.dao.DuplicateKeyException exception) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "DUPLICATE_RESELLER_OR_ACCOUNT",
                    "代理编码或登录邮箱已存在");
        }
        var territory = request.territory();
        revenue.addTerritory(id, actorId, new SaasRevenueDtos.CreateTerritoryAssignmentRequest(
                territory.province(), territory.city(), territory.level() == TerritoryLevel.PROVINCE,
                territory.effectiveFrom(), territory.provinceConfirmation()));
        return jdbc.queryForObject(PARTNER_SUMMARY + "where p.id = ?", ResellerService::mapPartner, id);
    }

    @Transactional
    public void resetPassword(UUID actorId, UUID resellerId, ResetResellerPasswordRequest request) {
        if (request.temporaryPassword().getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "临时密码不能超过 72 个 UTF-8 字节");
        }
        var rows = jdbc.query("""
                select u.id, u.email, u.password_hash from reseller_partners p
                join auth_users u on u.id = p.owner_user_id
                where p.id = ? and u.role = 'RESELLER_ADMIN' and u.email is not null and u.account_status <> 'DELETED'
                for update of u
                """, (rs, row) -> new ResellerCredentials(rs.getObject("id", UUID.class), rs.getString("email"),
                rs.getString("password_hash")), resellerId);
        if (rows.isEmpty()) throw new BusinessApiException(HttpStatus.NOT_FOUND, "RESELLER_NOT_FOUND", "代理账号不存在");
        var account = rows.getFirst();
        if (passwordEncoder.matches(request.temporaryPassword(), account.hash())) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "PASSWORD_UNCHANGED", "临时密码不能与当前密码相同");
        }
        jdbc.update("update auth_users set password_hash = ?, password_change_required = true, profile_updated_at = now() where id = ?",
                passwordEncoder.encode(request.temporaryPassword()), account.id());
        jdbc.update("update auth_sessions set revoked_at = now() where user_id = ? and revoked_at is null", account.id());
        audit.record(actorId, "RESELLER_PASSWORD_RESET", "RESELLER", resellerId, "重置代理登录密码：" + account.email());
    }

    public ResellerLevel level(UUID userId) {
        return jdbc.query("select territory.level from reseller_partners p " + PARTNER_LEVEL_JOIN
                + "where p.owner_user_id=? and p.status='ACTIVE'", (rs, row) -> ResellerLevel.valueOf(rs.getString(1)),
                userId).stream().findFirst().orElse(ResellerLevel.UNASSIGNED);
    }

    public Promotion promotion(UUID reseller) {
        return jdbc.query("""
                with period as (
                    select (now() at time zone 'Asia/Shanghai')::date today,
                           date_trunc('month', now() at time zone 'Asia/Shanghai')::date month_start
                ), referred as (
                    select r.company_id, (r.registered_at at time zone 'Asia/Shanghai')::date signup,
                           cert.status='APPROVED' certified, payments.*
                    from saas_company_referrals r
                    join auth_companies c on c.id=r.company_id and not c.is_demo
                    left join company_certifications cert on cert.company_id=r.company_id
                    cross join lateral (
                        select min(paid_on) first_paid, bool_or(subscription) subscribed, sum(amount) receipts
                        from (
                            select a.received_on paid_on, true subscription, a.amount_cents amount
                            from saas_orders o join saas_order_receipts a on a.order_id=o.id
                            where o.company_id=r.company_id and o.payment_channel<>'SANDBOX'
                            union all
                            select (o.paid_at at time zone 'Asia/Shanghai')::date, false, o.amount_cents
                            from credit_recharge_orders o where o.company_id=r.company_id and o.status='PAID'
                                and o.paid_at is not null and o.payment_channel is distinct from 'SANDBOX'
                        ) cash where paid_on <= (select today from period)
                    ) payments
                    where r.promoter_id=?
                ), performance as (
                    select count(*) registrations, count(*) filter(where signup>=month_start) new_companies,
                           count(*) filter(where certified) verified, count(*) filter(where subscribed) subscriptions,
                           count(first_paid) paying, count(*) filter(where first_paid>=month_start) first_this_month,
                           coalesce(sum(receipts),0) gross
                    from referred cross join period
                ), earnings as (
                    select coalesce(sum(share) filter(where entry_on>=month_start),0) monthly, coalesce(sum(share),0) total
                    from (
                        select order_id, province_share_cents share from saas_order_revenue_shares where province_reseller_id=?
                        union all select order_id, city_share_cents from saas_order_revenue_shares where city_reseller_id=?
                        union all select order_id, province_share_cents from credit_recharge_revenue_shares where province_reseller_id=?
                        union all select order_id, city_share_cents from credit_recharge_revenue_shares where city_reseller_id=?
                    ) shares join saas_order_revenue_events using(order_id) cross join period
                    where kind='RECEIPT' and entry_on<=today
                )
                select p.promotion_code, exists(select 1 from saas_current_territories t where t.reseller_id=p.id),
                       registrations, new_companies, verified, subscriptions, paying, first_this_month, gross, monthly, total
                from reseller_partners p cross join performance cross join earnings where p.id=?
                """, (rs, row) -> new Promotion(rs.getString(1), rs.getBoolean(2), rs.getLong(3),
                rs.getLong(4), rs.getLong(5), rs.getLong(6), rs.getLong(7), rs.getLong(8), rs.getLong(9),
                rs.getLong(10), rs.getLong(11)), reseller, reseller, reseller, reseller, reseller, reseller)
                .stream().findFirst().orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "代理不存在"));
    }

    private List<CitySummary> cities(UUID reseller) {
        return jdbc.query("""
                with provinces as (
                    select distinct province_code from saas_current_territories
                    where reseller_id=? and city is null and receives_province_share
                )
                select province.name, city.name, p.name, t.effective_until,
                    count(c.id), count(a.company_id),
                    count(c.id) filter (where sub.status='ACTIVE' and sub.expires_at>now()),
                    count(c.id) filter (where c.created_at >=
                        date_trunc('month',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')
                from provinces q join saas_regions province on province.code=q.province_code
                join saas_regions city on city.parent_code=province.code
                left join saas_service_cities sc on sc.city_code=city.code
                left join reseller_partners p on p.id=sc.reseller_id
                left join saas_current_territories t on t.reseller_id=p.id and t.city_code=city.code
                left join auth_companies c on c.registered_city_code=city.code
                    and c.registered_province_code=province.code and not c.is_demo
                left join saas_service_companies a on a.company_id=c.id
                left join company_subscriptions sub on sub.company_id=c.id
                group by province.code, city.code, p.id, t.effective_until order by province.code, city.code
                """, (rs, row) -> new CitySummary(rs.getString(1), rs.getString(2), rs.getString(3),
                rs.getObject(4, LocalDate.class), rs.getLong(5), rs.getLong(6), rs.getLong(7), rs.getLong(8)), reseller);
    }

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public ResellerDashboard dashboard(UUID userId) {
        var partners = jdbc.query(PARTNER_SUMMARY + "where p.owner_user_id = ?", ResellerService::mapPartner, userId);
        if (partners.isEmpty()) throw new BusinessApiException(HttpStatus.FORBIDDEN, "RESELLER_NOT_ASSIGNED", "代理账号尚未关联代理资料");
        var partner = partners.getFirst();
        if (!"ACTIVE".equals(partner.status())) throw new BusinessApiException(HttpStatus.FORBIDDEN, "RESELLER_SUSPENDED", "代理账号已暂停");
        var companies = jdbc.query("""
                select c.id, c.name, c.created_at, account.email, c.service_revision, binding.custody_until,
                       binding.handover_requested_at is not null requested, dest.name successor,
                       coalesce(cert.status, 'NOT_SUBMITTED') as certification_status,
                       plan.name as plan_name,
                       case when s.status in ('ACTIVE', 'TRIALING') and s.expires_at <= statement_timestamp()
                            then 'EXPIRED' else s.status end as subscription_status,
                       s.expires_at,
                       (select count(*) from material_quotes m where m.company_id = c.id) as material_count,
                       coalesce(plan.material_limit, 0) as material_limit,
                       (select count(*) from business_cases bc where bc.company_id = c.id) as case_count,
                       coalesce(plan.case_limit, 0) as case_limit,
                       coalesce((select sum(usage.units - usage.extra_units) from saas_usage_ledger usage
                                 where usage.company_id = c.id and usage.subscription_id = s.id
                                   and usage.usage_type = 'AI_GENERATION'
                                   and usage.created_at >= period.starts_at), 0) as generation_used,
                       coalesce(plan.generation_quota, 0) as generation_quota,
                       coalesce(link.assigned_at, c.created_at) as assigned_at,
                       follow_up.status as follow_up_status, follow_up.next_contact_on,
                       case when pending.id is null then null
                            when pending.reseller_id is not null or pending.plan_id = s.plan_id then 'RENEWAL'
                            else 'SUBSCRIPTION' end as pending_subscription_review
                from saas_service_companies link
                join auth_companies c on c.id=link.company_id
                join company_reseller_links binding on binding.company_id=c.id
                left join saas_service_cities sc on binding.custody_until is not null and sc.city_code=c.registered_city_code
                left join reseller_partners dest on dest.id=sc.reseller_id
                left join lateral (
                    select u.email from auth_users u
                    where u.company_id = c.id and u.role = 'COMPANY_ADMIN'
                      and u.account_status = 'ACTIVE' and u.email is not null
                    order by u.created_at, u.id
                    limit 1
                ) account on true
                left join lateral (
                    select f.status, f.next_contact_on from reseller_company_follow_ups f
                    where f.reseller_id = link.reseller_id and f.company_id = c.id
                    order by f.sequence_number desc
                    limit 1
                ) follow_up on true
                left join company_certifications cert on cert.company_id = c.id
                left join company_subscriptions s on s.company_id = c.id
                left join saas_plans plan on plan.id = s.plan_id
                left join saas_orders pending on pending.company_id = c.id
                    and pending.payment_channel = 'MANUAL' and pending.status = 'PENDING'
                """ + GENERATION_PERIOD_JOIN + """
                where link.reseller_id = ?
                order by c.name, c.id
                """, (rs, row) -> new ResellerDashboardCompany(rs.getObject("id", UUID.class), rs.getString("name"),
                rs.getString("email"), rs.getString("certification_status"), rs.getString("plan_name"),
                rs.getString("subscription_status"), rs.getTimestamp("expires_at") == null ? null : rs.getTimestamp("expires_at").toInstant(),
                rs.getLong("material_count"), rs.getInt("material_limit"), rs.getLong("case_count"), rs.getInt("case_limit"),
                rs.getLong("generation_used"), rs.getInt("generation_quota"),
                rs.getTimestamp("assigned_at") == null ? rs.getTimestamp("created_at").toInstant() : rs.getTimestamp("assigned_at").toInstant(),
                mapFollowUpSummary(rs), mapPendingSubscriptionReview(rs), rs.getObject("custody_until", LocalDate.class),
                rs.getBoolean("requested"),rs.getString("successor"),rs.getInt("service_revision")), partner.id());
        var activeSubscriptions = companies.stream().filter(item -> "ACTIVE".equals(item.subscriptionStatus())
                || "TRIALING".equals(item.subscriptionStatus())).count();
        var expiredSubscriptions = companies.stream().filter(item -> "EXPIRED".equals(item.subscriptionStatus())
                || (item.subscriptionStatus() == null && item.planName() == null)).count();
        return new ResellerDashboard(new ResellerPartner(partner.id(), partner.code(), partner.name(), partner.contactName(),
                partner.contactInfo(), partner.status(), partner.loginEmail(), companies.size(), partner.createdAt(),
                partner.updatedAt(), partner.level()),
                companies.size(), activeSubscriptions, expiredSubscriptions, companies, cities(partner.id()), promotion(partner.id()),
                leadTasks(partner.id(),userId));
    }

    private LeadTasks leadTasks(UUID partner, UUID user) {
        return jdbc.queryForObject("""
                select count(*) filter(where sc.reseller_id=? and l.stage='NEW'),
                       count(*) filter(where sc.reseller_id=? and l.next_on<=(now() at time zone 'Asia/Shanghai')::date),
                       count(*) filter(where l.reseller_id is null and l.origin_province_id=sp.reseller_id
                          and sp.reseller_id=? and l.created_by=?)
                from saas_sales_leads l join saas_regions c on c.code=l.city_code
                left join saas_service_cities sc on sc.city_code=c.code and sc.reseller_id=l.reseller_id
                left join saas_service_provinces sp on sp.province_code=c.parent_code
                where l.company_id is null and l.stage not in ('LOST','CLOSED')
                    and (l.reseller_id=? or l.origin_province_id=?)
                """,(rs,n)->new LeadTasks(rs.getInt(1),rs.getInt(2),rs.getInt(3)),partner,partner,partner,user,partner,partner);
    }

    @Transactional
    public FollowUpPage followUps(UUID userId, UUID companyId, UUID before) {
        var resellerId = requireAssignedCompany(userId, companyId).id();
        long beforeSequence = Long.MAX_VALUE;
        if (before != null) {
            beforeSequence = jdbc.query("""
                    select sequence_number from reseller_company_follow_ups
                    where reseller_id = ? and company_id = ? and id = ?
                    """, (rs, row) -> rs.getLong(1), resellerId, companyId, before).stream().findFirst()
                    .orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "跟进记录不存在"));
        }
        var records = jdbc.query("""
                select id, status, note, next_contact_on, created_at from reseller_company_follow_ups
                where reseller_id = ? and company_id = ? and sequence_number < ?
                order by sequence_number desc limit ?
                """, (rs, row) -> mapFollowUpRecord(rs), resellerId, companyId, beforeSequence, FOLLOW_UP_PAGE_SIZE + 1);
        if (records.size() <= FOLLOW_UP_PAGE_SIZE) return new FollowUpPage(records, null);
        return new FollowUpPage(records.subList(0, FOLLOW_UP_PAGE_SIZE), records.get(FOLLOW_UP_PAGE_SIZE - 1).id());
    }

    private static PendingSubscriptionReview mapPendingSubscriptionReview(ResultSet rs) throws SQLException {
        var pending = rs.getString("pending_subscription_review");
        return pending == null ? null : PendingSubscriptionReview.valueOf(pending);
    }

    @Transactional
    public FollowUpRecord saveFollowUp(UUID userId, UUID companyId, UUID recordId, SaveFollowUpRequest request) {
        var resellerId = requireAssignedCompany(userId, companyId).id();
        var note = request.note().strip();
        if (note.isBlank() || note.indexOf('\0') >= 0) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "请输入有效的跟进备注");
        }
        if (request.nextContactOn() != null
                && (request.nextContactOn().getYear() < 1 || request.nextContactOn().getYear() > 9999)) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "下次联系日期无效");
        }
        jdbc.update("""
                insert into reseller_company_follow_ups(reseller_id, company_id, id, status, note, next_contact_on)
                values (?, ?, ?, ?, ?, ?)
                on conflict (reseller_id, company_id, id) do nothing
                """, resellerId, companyId, recordId, request.status().name(), note, request.nextContactOn());
        var record = jdbc.queryForObject("""
                select id, status, note, next_contact_on, created_at from reseller_company_follow_ups
                where reseller_id = ? and company_id = ? and id = ?
                """, (rs, row) -> mapFollowUpRecord(rs), resellerId, companyId, recordId);
        if (record.status() != request.status() || !record.note().equals(note)
                || !Objects.equals(record.nextContactOn(), request.nextContactOn())) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "FOLLOW_UP_ID_CONFLICT", "这条跟进记录已保存，请查看历史");
        }
        return record;
    }

    AssignedReseller requireAssignedCompany(UUID userId, UUID companyId) {
        return assigned(userId, companyId, true).orElseThrow(() ->
                new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "企业暂不可查看"));
    }

    // Lock the binding as well as the partner until the follow-up or renewal commits.
    private java.util.Optional<AssignedReseller> assigned(UUID id, UUID companyId, boolean byUser) {
        jdbc.execute("lock table reseller_territories in share mode");
        return jdbc.query("""
                select p.id, p.code, p.name from company_reseller_links l
                join reseller_partners p on p.id=l.reseller_id
                join saas_service_companies a on a.company_id=l.company_id and a.reseller_id=l.reseller_id
                where l.company_id=? and p.status='ACTIVE' and
                """ + (byUser ? "p.owner_user_id" : "p.id") + "=? for share of l,p",
                (rs, row) -> new AssignedReseller(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3)),
                companyId, id).stream().findFirst();
    }

    void requireCurrentRenewalAgent(UUID resellerId, UUID companyId) {
        if (assigned(resellerId, companyId, false).isEmpty())
            throw new BusinessApiException(HttpStatus.CONFLICT, "RENEWAL_RESELLER_CHANGED", "企业服务代理已变更，请退回原申请");
    }

    private static FollowUpSummary mapFollowUpSummary(ResultSet rs) throws SQLException {
        var status = rs.getString("follow_up_status");
        return status == null ? null : new FollowUpSummary(FollowUpStatus.valueOf(status),
                rs.getObject("next_contact_on", LocalDate.class));
    }

    private static FollowUpRecord mapFollowUpRecord(ResultSet rs) throws SQLException {
        return new FollowUpRecord(rs.getObject("id", UUID.class), FollowUpStatus.valueOf(rs.getString("status")),
                rs.getString("note"), rs.getObject("next_contact_on", LocalDate.class), rs.getTimestamp("created_at").toInstant());
    }

    public ResellerCompany forCompany(UUID companyId) {
        var rows = jdbc.query("""
                select c.id as company_id, c.name as company_name, p.id as reseller_id,
                       p.code as reseller_code, p.name as reseller_name, p.status,
                       l.assigned_at, l.updated_at, territory.level
                from auth_companies c
                join company_reseller_links l on l.company_id = c.id
                join saas_service_companies a on a.company_id=c.id and a.reseller_id=l.reseller_id
                join reseller_partners p on p.id = l.reseller_id
                """ + PARTNER_LEVEL_JOIN + """
                where c.id = ?
                """, (rs, row) -> new ResellerCompany(rs.getObject("company_id", UUID.class), rs.getString("company_name"),
                rs.getObject("reseller_id", UUID.class), rs.getString("reseller_code"), rs.getString("reseller_name"),
                rs.getString("status"), rs.getTimestamp("assigned_at").toInstant(), rs.getTimestamp("updated_at").toInstant(),
                ResellerLevel.valueOf(rs.getString("level"))), companyId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private static final String ASSIGNMENTS = """
            select c.id, c.name, c.registered_province, c.registered_city, l.reseller_id, current_owner.name,
                   sc.reseller_id, candidate.name, c.service_revision,
                   case when c.registered_province_code is null or c.registered_city_code is null then 'REGION'
                        when sc.reseller_id is null and exists (
                            select 1 from saas_current_territories t where t.city is not null
                              and t.province_code=c.registered_province_code and t.city_code=c.registered_city_code
                        ) then 'CONFLICT'
                        when l.custody_until is not null then
                            case when active.company_id is null then 'CUSTODY_ENDED'
                                 when sc.reseller_id is not null or l.handover_requested_at is not null then 'HANDOVER'
                                 else 'CUSTODY' end
                        when l.reseller_id is null and exists (
                            select 1 from reseller_territories t join reseller_partners p on p.id=t.reseller_id
                            where t.province_code=c.registered_province_code and t.city_code=c.registered_city_code
                                and t.city is not null and p.status='SUSPENDED'
                                and (now() at time zone 'Asia/Shanghai')::date between t.effective_from
                                    and coalesce(t.effective_until,'infinity'::date)
                        ) and sc.reseller_id is null then 'SUSPENDED'
                        when l.reseller_id is null then 'UNASSIGNED'
                        when current_owner.status <> 'ACTIVE' then 'SUSPENDED'
                        when l.reseller_id = sc.reseller_id then 'ASSIGNED'
                        else 'MISMATCH' end as state, promoter.name, referral.promotion_code,
                   sp.reseller_id, provincial.name, l.custody_until, l.handover_requested_at is not null
            from auth_companies c left join company_reseller_links l on l.company_id=c.id
            left join saas_service_companies active on active.company_id=c.id
            left join saas_regions city on city.code=c.registered_city_code and city.parent_code=c.registered_province_code
            left join saas_service_provinces sp on sp.province_code=city.parent_code
            left join reseller_partners provincial on provincial.id=sp.reseller_id
            left join reseller_partners current_owner on current_owner.id=l.reseller_id
            left join saas_service_cities sc on sc.province_code=c.registered_province_code and sc.city_code=c.registered_city_code
            left join reseller_partners candidate on candidate.id=sc.reseller_id
            left join saas_company_referrals referral on referral.company_id=c.id
            left join reseller_partners promoter on promoter.id=referral.promoter_id
            """;

    private static ServiceAssignment assignment(ResultSet rs, int index) throws SQLException {
        return new ServiceAssignment(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getString(4),
                rs.getObject(5, UUID.class), rs.getString(6), rs.getObject(7, UUID.class), rs.getString(8),
                rs.getInt(9), rs.getString(10), rs.getString(11), rs.getString(12),
                rs.getObject(13,UUID.class),rs.getString(14),rs.getObject(15,LocalDate.class),rs.getBoolean(16));
    }

    public List<ServiceAssignment> assignments() {
        return jdbc.query(ASSIGNMENTS + "order by c.name,c.id", ResellerService::assignment);
    }

    public List<Handover> handovers(UUID company) {
        ensureCompany(company);
        return jdbc.query("""
                select h.revision, old.name, dest.name, h.reason, h.actor_id,
                    case when h.actor_id='00000000-0000-0000-0000-000000000000' then '系统自动分配'
                         else u.display_name end, h.changed_at
                from saas_company_handovers h left join reseller_partners old on old.id=h.previous_reseller
                left join reseller_partners dest on dest.id=h.next_reseller
                left join auth_users u on u.id=h.actor_id where h.company_id=? order by h.revision desc
                """, (rs,i) -> new Handover(rs.getInt(1), rs.getString(2), rs.getString(3), rs.getString(4),
                rs.getObject(5, UUID.class), rs.getString(6), rs.getTimestamp(7).toInstant()), company);
    }

    private ServiceAssignment lockAssignment(UUID company, Integer revision) {
        if (jdbc.queryForList("select id from auth_companies where id=? for update", UUID.class, company).isEmpty())
            throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "企业不存在");
        var state = jdbc.queryForObject(ASSIGNMENTS + "where c.id=?", ResellerService::assignment, company);
        if (revision != null && revision != state.revision()) throw assignmentChanged();
        return state;
    }

    private BusinessApiException assignmentChanged() {
        return new BusinessApiException(HttpStatus.CONFLICT, "ASSIGNMENT_CHANGED", "请刷新企业归属后重新确认交接");
    }

    private void recordChange(ServiceAssignment state, UUID next, UUID actor, String reason) {
        var note = clean(reason);
        if (note == null) note = next == null ? "总部解除服务关系" : "总部确认服务归属";
        jdbc.update("update auth_companies set service_revision=service_revision+1 where id=?", state.companyId());
        jdbc.update("""
                insert into saas_company_handovers(company_id,revision,previous_reseller,next_reseller,actor_id,reason)
                values (?,?,?,?,?,?)
                """, state.companyId(), state.revision()+1, state.ownerId(), next, actor, note);
        audit.record(actor, "SAAS_COMPANY_HANDOVER", "COMPANY", state.companyId(),
                "企业服务归属第 " + (state.revision()+1) + " 次变更：" + state.ownerId() + " → " + next);
    }

    @Transactional
    public ResellerCompany assign(UUID resellerId, UUID companyId, ResellerLevel expectedLevel, UUID actor,
                                  Integer revision, String reason) {
        // Keep the effective territory stable until the company assignment has been saved.
        jdbc.execute("lock table reseller_territories in share mode");
        var reseller = jdbc.query("""
                select p.status, territory.level from reseller_partners p
                """ + PARTNER_LEVEL_JOIN + "where p.id = ? for share of p",
                (rs, row) -> new AssignmentTarget(rs.getString("status"), ResellerLevel.valueOf(rs.getString("level"))),
                resellerId).stream().findFirst()
                .orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "代理不存在"));
        if (!"ACTIVE".equals(reseller.status())) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "RESELLER_SUSPENDED", "已暂停的代理无法分配企业");
        }
        if (reseller.level() == ResellerLevel.UNASSIGNED || reseller.level() == ResellerLevel.PENDING) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "RESELLER_LEVEL_REQUIRED", "请先设置代理级别和辖区，待合同生效后再分配企业");
        }
        if (expectedLevel != null && reseller.level() != expectedLevel) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "RESELLER_LEVEL_CHANGED", "代理级别已变更，请刷新后确认分配");
        }
        var state = lockAssignment(companyId, revision);
        if (!resellerId.equals(state.candidateId()))
            throw new BusinessApiException(HttpStatus.CONFLICT, "CITY_SCOPE_REQUIRED", "只能分配给企业注册地唯一有效的市代，请核对地区与合同");
        if (resellerId.equals(state.ownerId())) {
            if (state.custodyUntil()!=null) throw new BusinessApiException(HttpStatus.CONFLICT,
                    "CUSTODY_ACTIVE", "同一代理转为市代服务前请先解除代管");
            return forCompany(companyId);
        }
        if (state.ownerId() != null && (revision == null || clean(reason) == null)) throw assignmentChanged();
        jdbc.update("""
                insert into company_reseller_links(company_id,reseller_id) values (?,?)
                on conflict(company_id) do update set reseller_id=excluded.reseller_id,
                    custody_until=null, custody_territory_id=null, handover_requested_at=null,
                    assigned_at=statement_timestamp(), updated_at=statement_timestamp()
                """, companyId, resellerId);
        recordChange(state, resellerId, actor, reason);
        return forCompany(companyId);
    }

    @Transactional
    public void grantCustody(UUID resellerId, UUID company, UUID actor, Custody grant) {
        if (grant.until().isBefore(LocalDate.now(SaasRevenueService.BUSINESS_ZONE)) || grant.until().getYear()>9999)
            throw new BusinessApiException(HttpStatus.BAD_REQUEST,"CUSTODY_DATE","代管截止日不能早于今天");
        jdbc.execute("lock table reseller_territories in share mode");
        var state = lockAssignment(company,grant.revision());
        if (state.ownerId()!=null || state.candidateId()!=null || !resellerId.equals(state.provinceId())
                || !List.of("UNASSIGNED","SUSPENDED").contains(state.status()))
            throw new BusinessApiException(HttpStatus.CONFLICT,"CUSTODY_SCOPE","仅限无有效市代且未绑定服务方的企业，由注册地唯一有效省代代管");
        int inserted = jdbc.update("""
                insert into company_reseller_links(company_id,reseller_id,custody_territory_id,custody_until)
                select c.id,p.id,sp.territory_id,? from auth_companies c
                join saas_service_provinces sp on sp.province_code=c.registered_province_code
                join reseller_partners p on p.id=sp.reseller_id
                where c.id=? and p.id=? and p.status='ACTIVE' for share of p
                """,grant.until(),company,resellerId);
        if (inserted!=1) throw assignmentChanged();
        recordChange(state,resellerId,actor,"总部授权代管至 " + grant.until() + " · " + grant.reason().strip());
    }

    @Transactional
    public void requestHandover(UUID user, UUID company, RequestHandover request) {
        jdbc.execute("lock table reseller_territories in share mode");
        int updated = jdbc.update("""
                update company_reseller_links l set handover_requested_at=statement_timestamp()
                from auth_companies c join saas_service_companies a on a.company_id=c.id
                join reseller_partners p on p.id=a.reseller_id
                where l.company_id=c.id and l.reseller_id=p.id and l.company_id=? and p.owner_user_id=?
                    and c.service_revision=? and l.custody_until is not null and l.handover_requested_at is null
                """,company,user,request.revision());
        if (updated!=1) throw assignmentChanged();
        audit.record(user,"SAAS_CUSTODY_HANDOVER_REQUEST","COMPANY",company,"省代申请移交代管企业，等待总部确认");
    }

    @Transactional
    public void unassign(UUID resellerId, UUID companyId, UUID actor, Integer revision, String reason) {
        var state = lockAssignment(companyId, revision);
        if (!resellerId.equals(state.ownerId())) throw assignmentChanged();
        jdbc.update("delete from company_reseller_links where company_id=? and reseller_id=?", companyId, resellerId);
        recordChange(state, null, actor, reason);
    }

    private void ensureReseller(UUID resellerId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from reseller_partners where id = ?)", Boolean.class, resellerId))) {
            throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "代理不存在");
        }
    }

    private void ensureCompany(UUID companyId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from auth_companies where id = ?)", Boolean.class, companyId))) {
            throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "企业不存在");
        }
    }

    private static String clean(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private record AssignmentTarget(String status, ResellerLevel level) { }

    private record ResellerCredentials(UUID id, String email, String hash) { }

    record AssignedReseller(UUID id, String code, String name) { }
}
