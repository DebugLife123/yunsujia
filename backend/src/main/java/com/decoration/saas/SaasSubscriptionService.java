package com.decoration.saas;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.beans.factory.annotation.Value;
import java.util.Optional;
import org.springframework.scheduling.annotation.Scheduled;

import static com.decoration.saas.SaasDtos.*;

@Service
public class SaasSubscriptionService {
    private final JdbcTemplate jdbc;
    private final boolean sandboxPaymentsEnabled;

    public SaasSubscriptionService(JdbcTemplate jdbc,
                                   @Value("${app.saas.sandbox-payments-enabled:false}") boolean sandboxPaymentsEnabled) {
        this.jdbc = jdbc;
        this.sandboxPaymentsEnabled = sandboxPaymentsEnabled;
    }

    @Scheduled(cron = "0 10 * * * *")
    @Transactional
    public void expireSubscriptions() {
        jdbc.update("""
                update company_subscriptions set status = 'EXPIRED', version = version + 1, updated_at = now()
                where status in ('TRIALING', 'ACTIVE') and expires_at <= now()
                """);
    }

    @Transactional
    public Subscription getOrCreate(UUID companyId) {
        var existing = find(companyId);
        if (existing == null) {
            var plan = jdbc.query("select id, trial_days from saas_plans where code = 'TRIAL' and active = true",
                    (rs, row) -> new TrialPlan(rs.getObject("id", UUID.class), rs.getInt("trial_days")));
            if (plan.isEmpty()) throw new IllegalStateException("TRIAL SaaS plan is missing");
            var now = Instant.now();
            var expires = now.plusSeconds(plan.getFirst().trialDays() * 86_400L);
            jdbc.update("""
                    insert into company_subscriptions(company_id, plan_id, status, started_at, expires_at, trial_ends_at)
                    values (?, ?, 'TRIALING', ?, ?, ?)
                    on conflict (company_id) do nothing
                    """, companyId, plan.getFirst().id(), Timestamp.from(now), Timestamp.from(expires), Timestamp.from(expires));
            existing = find(companyId);
        }
        if (existing == null) throw new IllegalStateException("Unable to initialize company subscription");
        if ((existing.status() == SubscriptionStatus.TRIALING || existing.status() == SubscriptionStatus.ACTIVE)
                && existing.expiresAt().isBefore(Instant.now())) {
            jdbc.update("update company_subscriptions set status = 'EXPIRED', version = version + 1, updated_at = ? where company_id = ? and version = ?",
                    Timestamp.from(Instant.now()), companyId, existing.version());
            existing = find(companyId);
        }
        return existing;
    }

    public void requireCaseCapacity(UUID companyId) {
        if (!isKnownCompany(companyId)) return;
        var subscription = getOrCreate(companyId);
        requireActive(subscription);
        if (subscription.caseLimit() > 0 && subscription.caseCount() >= subscription.caseLimit()) {
            throw limitReached("案例", subscription.caseLimit());
        }
    }

    public void requireMaterialCapacity(UUID companyId) {
        if (!isKnownCompany(companyId)) return;
        var subscription = getOrCreate(companyId);
        requireActive(subscription);
        if (subscription.materialLimit() > 0 && subscription.materialCount() >= subscription.materialLimit()) {
            throw limitReached("材料报价", subscription.materialLimit());
        }
    }

    @Transactional
    public void reserveGenerationUsage(UUID companyId, UUID referenceId, long units) {
        if (units <= 0 || !isKnownCompany(companyId)) return;
        var subscription = getOrCreate(companyId);
        requireActive(subscription);
        var key = "generation:" + referenceId;
        var alreadyReserved = jdbc.queryForObject("""
                select exists(select 1 from saas_usage_ledger where subscription_id = ? and idempotency_key = ?)
                """, Boolean.class, subscription.id(), key);
        if (Boolean.TRUE.equals(alreadyReserved)) return;

        // Serialize reservations for the same subscription so concurrent task creation
        // cannot consume more than the plan quota.
        jdbc.queryForObject("select id from company_subscriptions where id = ? for update", UUID.class, subscription.id());
        var used = jdbc.queryForObject("""
                select coalesce(sum(units), 0) from saas_usage_ledger
                where subscription_id = ? and usage_type = 'AI_GENERATION'
                """, Long.class, subscription.id());
        if (subscription.generationQuota() > 0 && used + units > subscription.generationQuota()) {
            throw limitReached("AI 生图", subscription.generationQuota());
        }
        jdbc.update("""
                insert into saas_usage_ledger(subscription_id, company_id, usage_type, units, reference_id, idempotency_key)
                values (?, ?, 'AI_GENERATION', ?, ?, ?)
                on conflict (subscription_id, idempotency_key) do nothing
                """, subscription.id(), companyId, units, referenceId, key);
    }

    @Transactional
    public void recordGenerationUsage(UUID companyId, UUID referenceId, long units) {
        if (units <= 0 || !isKnownCompany(companyId)) return;
        var subscription = getOrCreate(companyId);
        var key = "generation:" + referenceId;
        var alreadyRecorded = jdbc.queryForObject("""
                select exists(select 1 from saas_usage_ledger where subscription_id = ? and idempotency_key = ?)
                """, Boolean.class, subscription.id(), key);
        if (Boolean.TRUE.equals(alreadyRecorded)) return;
        jdbc.update("""
                insert into saas_usage_ledger(subscription_id, company_id, usage_type, units, reference_id, idempotency_key)
                values (?, ?, 'AI_GENERATION', ?, ?, ?)
                on conflict (subscription_id, idempotency_key) do nothing
                """, subscription.id(), companyId, units, referenceId, key);
    }

    @Transactional
    public void releaseGenerationUsage(UUID companyId, UUID referenceId) {
        if (referenceId == null || !isKnownCompany(companyId)) return;
        var subscription = find(companyId);
        if (subscription == null) return;
        jdbc.update("delete from saas_usage_ledger where subscription_id = ? and idempotency_key = ?",
                subscription.id(), "generation:" + referenceId);
    }

    public UsageSummary generationUsage(UUID companyId) {
        var subscription = getOrCreate(companyId);
        var entries = jdbc.query("""
                select id, usage_type, units, reference_id, created_at
                from saas_usage_ledger
                where subscription_id = ? and usage_type = 'AI_GENERATION'
                order by created_at desc, id desc limit 50
                """, (rs, row) -> new UsageEntry(rs.getObject("id", UUID.class), rs.getString("usage_type"),
                rs.getLong("units"), rs.getObject("reference_id", UUID.class), rs.getTimestamp("created_at").toInstant()),
                subscription.id());
        var remaining = subscription.generationQuota() > 0
                ? Math.max(0, subscription.generationQuota() - subscription.generationUsed())
                : Long.MAX_VALUE;
        return new UsageSummary(subscription.id(), subscription.generationUsed(), subscription.generationQuota(), remaining, entries);
    }

    public List<Plan> listPlans() {
        return jdbc.query("""
                select code, name, trial_days, generation_quota, storage_limit_bytes, material_limit, case_limit, monthly_price_cents, active
                from saas_plans where active = true and code <> 'TRIAL' order by monthly_price_cents, code
                """, (rs, row) -> new Plan(rs.getString("code"), rs.getString("name"), rs.getInt("trial_days"),
                rs.getInt("generation_quota"), rs.getLong("storage_limit_bytes"), rs.getInt("material_limit"), rs.getInt("case_limit"),
                rs.getLong("monthly_price_cents"), rs.getBoolean("active")));
    }

    public List<Plan> listAdminPlans() {
        return jdbc.query("""
                select code, name, trial_days, generation_quota, storage_limit_bytes, material_limit, case_limit, monthly_price_cents, active
                from saas_plans order by monthly_price_cents, code
                """, this::mapPlan);
    }

    @Transactional
    public Plan updatePlan(UUID actorId, String code, UpdatePlanRequest request) {
        var normalized = code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
        if (normalized.isBlank() || request == null || request.name() == null || request.name().isBlank()) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_PLAN", "套餐名称不能为空");
        }
        if (request.trialDays() < 0 || request.generationQuota() < 0 || request.storageLimitBytes() < 0
                || request.materialLimit() < 0 || request.caseLimit() < 0 || request.monthlyPriceCents() < 0) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_PLAN", "套餐额度和价格不能为负数");
        }
        if (normalized.equals("TRIAL") && !request.active()) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "TRIAL_PLAN_REQUIRED", "试用套餐用于初始化企业账号，不能停用");
        }
        var changed = jdbc.update("""
                update saas_plans set name = ?, trial_days = ?, generation_quota = ?, storage_limit_bytes = ?,
                    material_limit = ?, case_limit = ?, monthly_price_cents = ?, active = ?
                where code = ?
                """, request.name().trim(), request.trialDays(), request.generationQuota(), request.storageLimitBytes(),
                request.materialLimit(), request.caseLimit(), request.monthlyPriceCents(), request.active(), normalized);
        if (changed == 0) throw new BusinessApiException(HttpStatus.NOT_FOUND, "PLAN_NOT_FOUND", "套餐不存在");
        new com.decoration.business.AdminAuditLogService(jdbc).record(actorId, "SAAS_PLAN_UPDATE", "SAAS_PLAN",
                jdbc.queryForObject("select id from saas_plans where code = ?", UUID.class, normalized), "更新套餐 " + normalized);
        return jdbc.query("select code, name, trial_days, generation_quota, storage_limit_bytes, material_limit, case_limit, monthly_price_cents, active from saas_plans where code = ?",
                (rs, row) -> mapPlan(rs, row), normalized).stream().findFirst().orElseThrow();
    }

    @Transactional
    public SubscriptionOrder createOrder(UUID companyId, CreateOrderRequest request, String idempotencyKey) {
        ensureCompany(companyId);
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 120) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "请提供有效的 Idempotency-Key");
        }
        var existing = findOrder(companyId, idempotencyKey.trim());
        if (existing != null) return existing;
        var planCode = request.planCode().trim().toUpperCase(Locale.ROOT);
        var plan = jdbc.query("select id, code, name, monthly_price_cents from saas_plans where code = ? and active = true",
                (rs, row) -> new OrderPlan(rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("name"), rs.getLong("monthly_price_cents")), planCode);
        if (plan.isEmpty() || "TRIAL".equals(plan.getFirst().code())) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "PLAN_NOT_AVAILABLE", "所选套餐不可购买");
        }
        var id = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        var orderNo = "SO" + java.time.format.DateTimeFormatter.ofPattern("yyyyMMddHHmmss")
                .withZone(java.time.ZoneOffset.UTC).format(now.toInstant()) + id.toString().replace("-", "").substring(0, 8).toUpperCase(Locale.ROOT);
        jdbc.update("""
                insert into saas_orders(id, order_no, company_id, plan_id, idempotency_key, amount_cents, payment_channel, created_at, updated_at)
                values (?, ?, ?, ?, ?, ?, 'SANDBOX', ?, ?)
                """, id, orderNo, companyId, plan.getFirst().id(), idempotencyKey.trim(), plan.getFirst().amountCents(), now, now);
        return findOrder(id).orElseThrow();
    }

    public List<SubscriptionOrder> listOrders(UUID companyId) {
        ensureCompany(companyId);
        return jdbc.query(orderSql() + " where o.company_id = ? order by o.created_at desc, o.id desc limit 50",
                this::mapOrder, companyId);
    }

    @Transactional
    public SubscriptionOrder cancelOrder(UUID companyId, UUID orderId) {
        ensureCompany(companyId);
        var order = jdbc.query(orderSql() + " where o.id = ? and o.company_id = ?", this::mapOrder, orderId, companyId)
                .stream().findFirst().orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在"));
        if (order.status() != OrderStatus.PENDING) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "ORDER_NOT_CANCELLABLE", "只有待确认订单可以取消");
        }
        var changed = jdbc.update("update saas_orders set status = 'CANCELLED', updated_at = ? where id = ? and company_id = ? and status = 'PENDING'",
                Timestamp.from(Instant.now()), orderId, companyId);
        if (changed == 0) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "ORDER_NOT_CANCELLABLE", "订单状态已发生变化，请刷新后重试");
        }
        return findOrder(orderId).orElseThrow();
    }

    public List<AdminSubscriptionOrder> listAdminOrders(String query, OrderStatus status) {
        var normalizedQuery = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        var sql = new StringBuilder("""
                select o.id, o.order_no, o.company_id, c.name as company_name, p.code, p.name,
                       o.amount_cents, o.status, o.payment_channel, o.created_at, o.paid_at,
                       o.reviewed_at, o.review_note, o.reseller_name, o.reseller_code,
                       o.company_confirmation, o.checkout_expires_at
                from saas_orders o
                join auth_companies c on c.id = o.company_id
                join saas_plans p on p.id = o.plan_id
                where 1 = 1
                """);
        var args = new java.util.ArrayList<Object>();
        if (!normalizedQuery.isBlank()) {
            sql.append(" and (lower(o.order_no) like ? or lower(c.name) like ? or lower(p.name) like ?)");
            var pattern = "%" + normalizedQuery + "%";
            args.add(pattern); args.add(pattern); args.add(pattern);
        }
        if (status != null) { sql.append(" and o.status = ?"); args.add(status.name()); }
        sql.append(" order by o.created_at desc, o.id desc limit 200");
        return jdbc.query(sql.toString(), this::mapAdminOrder, args.toArray());
    }

    @Transactional(readOnly = true)
    public AdminSubscriptionOrderDetail adminOrderDetail(UUID orderId) {
        var order = jdbc.query("""
                select o.id, o.order_no, o.company_id, c.name as company_name, p.code, p.name,
                       o.amount_cents, o.status, o.payment_channel, o.created_at, o.paid_at,
                       o.reviewed_at, o.review_note, o.reseller_name, o.reseller_code,
                       o.company_confirmation, o.checkout_expires_at
                from saas_orders o
                join auth_companies c on c.id = o.company_id
                join saas_plans p on p.id = o.plan_id
                where o.id = ?
                """, this::mapAdminOrder, orderId)
                .stream().findFirst().orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在"));
        return new AdminSubscriptionOrderDetail(order, find(order.companyId()), listAdminCompanyOrders(order.companyId()));
    }

    private List<AdminSubscriptionOrder> listAdminCompanyOrders(UUID companyId) {
        return jdbc.query("""
                select o.id, o.order_no, o.company_id, c.name as company_name, p.code, p.name,
                       o.amount_cents, o.status, o.payment_channel, o.created_at, o.paid_at,
                       o.reviewed_at, o.review_note, o.reseller_name, o.reseller_code,
                       o.company_confirmation, o.checkout_expires_at
                from saas_orders o
                join auth_companies c on c.id = o.company_id
                join saas_plans p on p.id = o.plan_id
                where o.company_id = ?
                order by o.created_at desc, o.id desc limit 50
                """, this::mapAdminOrder, companyId);
    }

    @Transactional
    public ResellerRenewals resellerRenewals(UUID userId, UUID companyId) {
        var reseller = requireAssignedCompany(userId, companyId);
        var orders = jdbc.query(orderSql() + """
                 where o.company_id = ? and o.reseller_id = ?
                 order by o.created_at desc, o.id desc limit 20
                """, this::mapOrder, companyId, reseller.id());
        return new ResellerRenewals(currentRenewalPlan(companyId), pendingManualApplication(companyId), orders);
    }

    @Transactional
    public SubscriptionOrder createResellerRenewal(UUID userId, UUID companyId, ResellerRenewalRequest request,
                                                   UUID requestId) {
        var reseller = requireAssignedCompany(userId, companyId);
        var planCode = request.planCode().strip().toUpperCase(Locale.ROOT);
        var confirmation = request.companyConfirmation().strip();
        if (confirmation.isBlank() || confirmation.indexOf('\0') >= 0) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "请输入有效的企业确认说明");
        }
        var key = "reseller-renewal:" + reseller.id() + ":" + requestId;
        var existing = findOrder(companyId, key);
        if (existing != null) {
            var sameConfirmation = jdbc.queryForObject("""
                    select exists(select 1 from saas_orders where id = ? and reseller_id = ? and company_confirmation = ?)
                    """, Boolean.class, existing.id(), reseller.id(), confirmation);
            if (!existing.planCode().equals(planCode) || !Boolean.TRUE.equals(sameConfirmation)) {
                throw new BusinessApiException(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "该申请已提交，请刷新后查看");
            }
            return existing;
        }
        if (Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from saas_orders where company_id = ? and status = 'PENDING')", Boolean.class, companyId))) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "PENDING_SUBSCRIPTION_APPLICATION", "已有待处理的订阅订单，请先查看该订单");
        }
        var current = currentRenewalPlan(companyId);
        if (current == null || !current.eligible() || !current.code().equals(planCode)) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "RENEWAL_PLAN_CHANGED", "当前套餐已变化或不可续费，请刷新核对后再处理");
        }
        var plan = jdbc.query("select id, name, monthly_price_cents from saas_plans where code = ? and active = true",
                (rs, row) -> new OrderPlan(rs.getObject("id", UUID.class), planCode,
                        rs.getString("name"), rs.getLong("monthly_price_cents")), planCode);
        if (plan.isEmpty() || "TRIAL".equals(planCode)) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "PLAN_NOT_AVAILABLE", "所选套餐暂不可申请");
        }
        var id = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        var orderNo = "SO" + java.time.format.DateTimeFormatter.ofPattern("yyyyMMddHHmmss")
                .withZone(java.time.ZoneOffset.UTC).format(now.toInstant()) + id.toString().replace("-", "").substring(0, 8).toUpperCase(Locale.ROOT);
        jdbc.update("""
                insert into saas_orders(id, order_no, company_id, plan_id, idempotency_key, amount_cents,
                                        status, payment_channel, created_at, updated_at,
                                        reseller_id, reseller_code, reseller_name, company_confirmation)
                values (?, ?, ?, ?, ?, 0, 'PENDING', 'MANUAL', ?, ?, ?, ?, ?, ?)
                """, id, orderNo, companyId, plan.getFirst().id(), key, now, now,
                reseller.id(), reseller.code(), reseller.name(), confirmation);
        return findOrder(id).orElseThrow();
    }

    private AssignedReseller requireAssignedCompany(UUID userId, UUID companyId) {
        var rows = jdbc.query("""
                select p.id, p.code, p.name
                from reseller_partners p
                join company_reseller_links l on l.reseller_id = p.id
                where p.owner_user_id = ? and p.status = 'ACTIVE' and l.company_id = ?
                """, (rs, row) -> new AssignedReseller(rs.getObject("id", UUID.class), rs.getString("code"),
                rs.getString("name")), userId, companyId);
        if (rows.isEmpty()) {
            throw new BusinessApiException(HttpStatus.FORBIDDEN, "RESELLER_NOT_ASSIGNED", "当前代理账号未负责该企业");
        }
        return rows.getFirst();
    }

    private RenewalPlan currentRenewalPlan(UUID companyId) {
        return jdbc.query("""
                select p.code, p.name, s.expires_at, p.active and p.code <> 'TRIAL' as eligible
                from company_subscriptions s join saas_plans p on p.id = s.plan_id
                where s.company_id = ?
                """, (rs, row) -> new RenewalPlan(rs.getString("code"), rs.getString("name"),
                rs.getTimestamp("expires_at").toInstant(), rs.getBoolean("eligible")), companyId)
                .stream().findFirst().orElse(null);
    }

    private PendingSubscriptionRequest pendingManualApplication(UUID companyId) {
        return jdbc.query("""
                select o.order_no, p.name, o.created_at
                from saas_orders o join saas_plans p on p.id = o.plan_id
                where o.company_id = ? and o.payment_channel = 'MANUAL' and o.status = 'PENDING'
                order by o.created_at desc, o.id desc limit 1
                """, (rs, row) -> new PendingSubscriptionRequest(rs.getString("order_no"), rs.getString("name"),
                rs.getTimestamp("created_at").toInstant()), companyId).stream().findFirst().orElse(null);
    }

    private record AssignedReseller(UUID id, String code, String name) { }

    private Plan mapPlan(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new Plan(rs.getString("code"), rs.getString("name"), rs.getInt("trial_days"),
                rs.getInt("generation_quota"), rs.getLong("storage_limit_bytes"), rs.getInt("material_limit"),
                rs.getInt("case_limit"), rs.getLong("monthly_price_cents"), rs.getBoolean("active"));
    }

    @Transactional
    public Subscription confirmSandbox(UUID orderId) {
        if (!sandboxPaymentsEnabled) throw new BusinessApiException(HttpStatus.CONFLICT, "SANDBOX_PAYMENT_DISABLED", "沙箱支付未启用");
        var order = findOrder(orderId).orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在"));
        if (order.status() == OrderStatus.PAID) return getOrCreate(orderCompany(orderId));
        if (order.status() != OrderStatus.PENDING) throw new BusinessApiException(HttpStatus.CONFLICT, "ORDER_NOT_PAYABLE", "订单当前不可支付");
        var now = Timestamp.from(Instant.now());
        jdbc.update("update saas_orders set status = 'PAID', paid_at = ?, updated_at = ? where id = ? and status = 'PENDING'", now, now, orderId);
        var planId = jdbc.queryForObject("select plan_id from saas_orders where id = ?", UUID.class, orderId);
        var companyId = orderCompany(orderId);
        var currentSubscription = jdbc.query("select started_at, expires_at from company_subscriptions where company_id = ? for update",
                (rs, row) -> new SubscriptionWindow(rs.getTimestamp("started_at").toInstant(), rs.getTimestamp("expires_at").toInstant()), companyId)
                .stream().findFirst().orElse(null);
        var extensionBase = currentSubscription == null || !currentSubscription.expiresAt().isAfter(now.toInstant())
                ? now.toInstant() : currentSubscription.expiresAt();
        var startedAt = currentSubscription == null || !currentSubscription.expiresAt().isAfter(now.toInstant())
                ? now.toInstant() : currentSubscription.startedAt();
        var expiresAt = extensionBase.plusSeconds(30L * 86_400L);
        jdbc.update("""
                insert into company_subscriptions(company_id, plan_id, status, started_at, expires_at, trial_ends_at, version, created_at, updated_at)
                values (?, ?, 'ACTIVE', ?, ?, null, 0, ?, ?)
                on conflict (company_id) do update set plan_id = excluded.plan_id, status = 'ACTIVE',
                    started_at = excluded.started_at, expires_at = excluded.expires_at, trial_ends_at = null,
                    version = company_subscriptions.version + 1, updated_at = excluded.updated_at
                """, companyId, planId, Timestamp.from(startedAt), Timestamp.from(expiresAt), now, now);
        return getOrCreate(companyId);
    }

    private void ensureCompany(UUID companyId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from auth_companies where id = ?)", Boolean.class, companyId))) {
            throw new BusinessApiException(HttpStatus.NOT_FOUND, "COMPANY_NOT_FOUND", "企业不存在");
        }
    }

    private String orderSql() {
        return "select o.id, o.order_no, p.code, p.name, o.amount_cents, o.status, o.payment_channel, o.created_at, o.paid_at, o.reviewed_at, o.review_note, o.reseller_name, o.reseller_code, o.company_confirmation, o.checkout_expires_at from saas_orders o join saas_plans p on p.id = o.plan_id";
    }

    private SubscriptionOrder mapOrder(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new SubscriptionOrder(rs.getObject("id", UUID.class), rs.getString("order_no"), rs.getString("code"), rs.getString("name"),
                rs.getLong("amount_cents"), OrderStatus.valueOf(rs.getString("status")), rs.getString("payment_channel"),
                rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("paid_at") == null ? null : rs.getTimestamp("paid_at").toInstant(),
                rs.getTimestamp("reviewed_at") == null ? null : rs.getTimestamp("reviewed_at").toInstant(), rs.getString("review_note"),
                rs.getString("reseller_name"), rs.getTimestamp("checkout_expires_at") == null ? null : rs.getTimestamp("checkout_expires_at").toInstant());
    }

    private AdminSubscriptionOrder mapAdminOrder(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        var order = mapOrder(rs, row);
        var confirmable = order.status() == OrderStatus.PENDING
                && ("MANUAL".equals(order.paymentChannel()) || (sandboxPaymentsEnabled && "SANDBOX".equals(order.paymentChannel())));
        return new AdminSubscriptionOrder(order.id(), order.orderNo(), rs.getObject("company_id", UUID.class),
                rs.getString("company_name"), order.planCode(), order.planName(), order.amountCents(), order.status(),
                order.paymentChannel(), order.createdAt(), order.paidAt(), order.reviewedAt(), order.reviewNote(),
                confirmable, order.resellerName(), rs.getString("reseller_code"), rs.getString("company_confirmation"));
    }

    @Transactional
    public AdminSubscriptionOrderDetail reviewManualOrder(UUID orderId, UUID actorId, ReviewOrderRequest request) {
        var rows = jdbc.query("""
                select o.status, o.payment_channel, o.company_id, o.plan_id, p.code as plan_code
                from saas_orders o join saas_plans p on p.id = o.plan_id
                where o.id = ? for no key update of o
                """, (rs, row) -> new ReviewRow(rs.getString("status"), rs.getString("payment_channel"),
                rs.getObject("company_id", UUID.class), rs.getObject("plan_id", UUID.class), rs.getString("plan_code")), orderId);
        if (rows.isEmpty()) {
            throw new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在");
        }
        var row = rows.getFirst();
        if (!"MANUAL".equals(row.channel())) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "INVALID_ORDER_CHANNEL", "此操作不适用于该订阅单");
        }
        var target = request.approved() ? OrderStatus.ACTIVATED : OrderStatus.REJECTED;
        if (target.name().equals(row.status())) return adminOrderDetail(orderId);
        if (!OrderStatus.PENDING.name().equals(row.status())) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "ORDER_NOT_REVIEWABLE", "申请状态已变化，请刷新后查看");
        }
        var note = request.note().strip();
        if (note.isBlank()) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "请填写审核意见");
        }
        jdbc.update("""
                update saas_orders set status = ?, review_note = ?, reviewed_at = statement_timestamp(),
                    updated_at = statement_timestamp()
                where id = ?
                """, target.name(), note, orderId);
        if (request.approved()) activateManualPlan(row.companyId(), row.planId());
        new com.decoration.business.AdminAuditLogService(jdbc).record(actorId,
                request.approved() ? "SAAS_ORDER_ACTIVATE" : "SAAS_ORDER_REJECT", "SAAS_ORDER", orderId, note);
        return adminOrderDetail(orderId);
    }

    private void activateManualPlan(UUID companyId, UUID planId) {
        var now = Timestamp.from(Instant.now());
        var current = jdbc.query("""
                select started_at, expires_at from company_subscriptions where company_id = ? for update
                """, (rs, row) -> new SubscriptionWindow(rs.getTimestamp("started_at").toInstant(),
                rs.getTimestamp("expires_at").toInstant()), companyId).stream().findFirst().orElse(null);
        var extensionBase = current == null || !current.expiresAt().isAfter(now.toInstant())
                ? now.toInstant() : current.expiresAt();
        var startedAt = current == null || !current.expiresAt().isAfter(now.toInstant())
                ? now.toInstant() : current.startedAt();
        var expiresAt = extensionBase.plusSeconds(30L * 86_400L);
        jdbc.update("""
                insert into company_subscriptions(company_id, plan_id, status, started_at, expires_at, trial_ends_at, version, created_at, updated_at)
                values (?, ?, 'ACTIVE', ?, ?, null, 0, ?, ?)
                on conflict (company_id) do update set plan_id = excluded.plan_id, status = 'ACTIVE',
                    started_at = excluded.started_at, expires_at = excluded.expires_at, trial_ends_at = null,
                    version = company_subscriptions.version + 1, updated_at = excluded.updated_at
                """, companyId, planId, Timestamp.from(startedAt), Timestamp.from(expiresAt), now, now);
    }

    private record ReviewRow(String status, String channel, UUID companyId, UUID planId, String planCode) { }

    private Optional<SubscriptionOrder> findOrder(UUID id) {
        var rows = jdbc.query(orderSql() + " where o.id = ?", this::mapOrder, id);
        return rows.stream().findFirst();
    }

    private SubscriptionOrder findOrder(UUID companyId, String key) {
        var rows = jdbc.query(orderSql() + " where o.company_id = ? and o.idempotency_key = ?", this::mapOrder, companyId, key);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private UUID orderCompany(UUID orderId) {
        return jdbc.queryForObject("select company_id from saas_orders where id = ?", UUID.class, orderId);
    }

    private static void requireActive(Subscription subscription) {
        if (subscription.status() == SubscriptionStatus.EXPIRED || subscription.status() == SubscriptionStatus.CANCELLED) {
            throw new com.decoration.shared.api.BusinessApiException(
                    org.springframework.http.HttpStatus.CONFLICT,
                    "SUBSCRIPTION_INACTIVE",
                    "当前企业订阅已过期或已取消，请联系平台续订后再继续添加资料");
        }
    }

    private boolean isKnownCompany(UUID companyId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from auth_companies where id = ?)", Boolean.class, companyId));
    }

    private static com.decoration.shared.api.BusinessApiException limitReached(String resource, int limit) {
        return new com.decoration.shared.api.BusinessApiException(
                org.springframework.http.HttpStatus.CONFLICT,
                "SUBSCRIPTION_LIMIT_REACHED",
                "当前套餐最多添加 " + limit + " 条" + resource + "，请升级套餐后继续添加");
    }

    private Subscription find(UUID companyId) {
        var rows = jdbc.query("""
                select s.id, s.company_id, p.code, p.name, s.status, s.started_at, s.expires_at, s.trial_ends_at,
                       p.generation_quota, p.storage_limit_bytes, p.material_limit, p.case_limit, p.monthly_price_cents,
                       s.version, s.updated_at,
                       (select count(*) from material_quotes m where m.company_id = s.company_id) as material_count,
                       (select count(*) from business_cases c where c.company_id = s.company_id) as case_count,
                       (select coalesce(sum(u.units), 0) from saas_usage_ledger u
                        where u.subscription_id = s.id and u.usage_type = 'AI_GENERATION') as generation_used
                from company_subscriptions s join saas_plans p on p.id = s.plan_id
                where s.company_id = ?
                """, (rs, row) -> new Subscription(
                rs.getObject("id", UUID.class), rs.getObject("company_id", UUID.class), rs.getString("code"),
                rs.getString("name"), rs.getLong("monthly_price_cents"), SubscriptionStatus.valueOf(rs.getString("status")),
                rs.getTimestamp("started_at").toInstant(), rs.getTimestamp("expires_at").toInstant(),
                rs.getTimestamp("trial_ends_at") == null ? null : rs.getTimestamp("trial_ends_at").toInstant(),
                rs.getInt("generation_quota"), rs.getLong("storage_limit_bytes"), rs.getInt("material_limit"),
                rs.getInt("case_limit"), rs.getLong("material_count"), rs.getLong("case_count"), rs.getLong("generation_used"),
                rs.getInt("version"), rs.getTimestamp("updated_at").toInstant()), companyId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private record TrialPlan(UUID id, int trialDays) { }
    private record OrderPlan(UUID id, String code, String name, long amountCents) { }
    private record SubscriptionWindow(Instant startedAt, Instant expiresAt) { }
}
