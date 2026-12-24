package com.decoration.saas;

import com.decoration.auth.PlatformContactService;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
public class CreditRechargeService {
    public record Order(UUID id, UUID userId, String email, int credits, int creditsPerYuan,
                        int amountCents, String status, String paymentReference, Instant createdAt, Instant paidAt,
                        PaymentChannel paymentChannel) { }
    public enum PaymentChannel { WECHAT, ALIPAY }
    public record TestProduct(boolean enabled, int priceCents, int credits, String name) { }
    record PaymentAttempt(Order order, long settingsRevision, String wechatCode) { }

    private final JdbcTemplate jdbc;
    private final PlatformContactService settings;
    private final boolean testProductEnabled;
    private final int testProductPriceCents;
    private final int testProductCredits;

    public CreditRechargeService(JdbcTemplate jdbc, PlatformContactService settings,
                                 @Value("${app.credit-payments.test-product-enabled:false}") boolean testProductEnabled,
                                 @Value("${app.credit-payments.test-product-price-cents:10}") int testProductPriceCents,
                                 @Value("${app.credit-payments.test-product-credits:1}") int testProductCredits) {
        if (testProductPriceCents < 1 || testProductPriceCents > 100_000) throw new IllegalArgumentException("Test product price must be between 1 and 100000 cents");
        if (testProductCredits < 1 || testProductCredits > 100_000) throw new IllegalArgumentException("Test product credits must be between 1 and 100000");
        this.jdbc = jdbc;
        this.settings = settings;
        this.testProductEnabled = testProductEnabled;
        this.testProductPriceCents = testProductPriceCents;
        this.testProductCredits = testProductCredits;
    }

    public TestProduct testProduct() {
        return new TestProduct(testProductEnabled, testProductPriceCents, testProductCredits, "支付验证测试套餐");
    }

    @Transactional
    public Order createTestOrder(UUID userId, String key) {
        if (!testProductEnabled) throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "测试套餐未开启");
        if (key == null || key.isBlank() || key.length() > 160) throw invalid("请求标识无效");
        String normalizedKey = key.trim();
        var existing = findByKey(userId, normalizedKey);
        if (existing != null) {
            if (existing.amountCents() != testProductPriceCents || existing.credits() != testProductCredits)
                throw invalid("同一请求标识不能用于不同充值档位");
            return existing;
        }
        int rate = Math.max(1, (int) Math.round(testProductCredits * 100.0 / testProductPriceCents));
        UUID id = UUID.randomUUID();
        int inserted = jdbc.update("""
                insert into credit_recharge_orders(id, user_id, idempotency_key, credits, credits_per_yuan, amount_cents)
                values (?, ?, ?, ?, ?, ?) on conflict (user_id, idempotency_key) do nothing
                """, id, userId, normalizedKey, testProductCredits, rate, testProductPriceCents);
        if (inserted == 1) return findById(id);
        var concurrent = findByKey(userId, normalizedKey);
        if (concurrent.credits() != testProductCredits || concurrent.amountCents() != testProductPriceCents)
            throw invalid("同一请求标识不能用于不同充值档位");
        return concurrent;
    }

    private final org.springframework.jdbc.core.RowMapper<Order> mapper = (rs, row) -> new Order(
            rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class), rs.getString("email"),
            rs.getInt("credits"), rs.getInt("credits_per_yuan"), rs.getInt("amount_cents"),
            rs.getString("status"), rs.getString("payment_reference"), rs.getTimestamp("created_at").toInstant(),
            rs.getTimestamp("paid_at") == null ? null : rs.getTimestamp("paid_at").toInstant(),
            rs.getString("payment_channel") == null ? null : PaymentChannel.valueOf(rs.getString("payment_channel")));

    public List<Order> forUser(UUID userId) { return list("where o.user_id = ?", userId); }
    public List<Order> forAdmin() { return list("", new Object[0]); }

    private List<Order> list(String condition, Object... args) {
        return jdbc.query("""
                select o.*, coalesce(u.email,u.phone) email from credit_recharge_orders o join auth_users u on u.id = o.user_id
                """ + condition + " order by o.created_at desc, o.id desc limit 100", mapper, args);
    }

    @Transactional
    public Order create(UUID userId, String key, int credits) {
        if (key == null || key.isBlank() || key.length() > 160) throw invalid("请求标识无效");
        if (credits != 99 && credits != 199) throw invalid("请选择有效的充值档位");
        String normalizedKey = key.trim();
        var existing = findByKey(userId, normalizedKey);
        if (existing != null) {
            if (existing.credits() != credits) throw invalid("同一请求标识不能用于不同充值档位");
            return existing;
        }
        int rate = settings.creditRechargeRate();
        int cents = Math.toIntExact(((long) credits * 100 + rate - 1) / rate);
        UUID id = UUID.randomUUID();
        int inserted = jdbc.update("""
                insert into credit_recharge_orders(id, user_id, idempotency_key, credits, credits_per_yuan, amount_cents)
                values (?, ?, ?, ?, ?, ?) on conflict (user_id, idempotency_key) do nothing
                """,
                id, userId, normalizedKey, credits, rate, cents);
        if (inserted == 1) return findById(id);
        var concurrent = findByKey(userId, normalizedKey);
        if (concurrent.credits() != credits) throw invalid("同一请求标识不能用于不同充值档位");
        return concurrent;
    }

    @Transactional
    public Order cancel(UUID userId, UUID id) {
        var order = lock(id);
        requireOwner(order, userId);
        if ("PENDING_PAYMENT".equals(order.status()) && order.paymentChannel() != null)
            throw conflict("PAYMENT_IN_PROGRESS", "订单已发起在线支付，请先核对付款状态");
        if ("PENDING_PAYMENT".equals(order.status())) jdbc.update("update credit_recharge_orders set status = 'CANCELLED' where id = ?", id);
        return findById(id);
    }

    @Transactional
    public Order confirmPaidAudited(UUID actor, UUID id, String reference) {
        var order = confirmPaid(id, reference);
        new com.decoration.business.AdminAuditLogService(jdbc).record(actor, "CREDIT_RECHARGE_CONFIRM", "CREDIT_RECHARGE", id, "核实充值到账：" + order.credits() + " 积分");
        return order;
    }

    @Transactional
    public Order confirmPaid(UUID id, String reference) {
        var order = lock(id);
        if (order.paymentChannel() != null)
            throw conflict("ONLINE_PAYMENT_REQUIRED", "在线支付订单由支付平台确认到账");
        return credit(order, reference);
    }

    @Transactional
    public PaymentAttempt beginPayment(UUID userId, UUID id, PaymentChannel channel, long settingsRevision) {
        var order = lock(id);
        requireOwner(order, userId);
        if (!"PENDING_PAYMENT".equals(order.status())) throw conflict("ORDER_NOT_PENDING", "订单不在待支付状态");
        if (order.paymentChannel() != null && order.paymentChannel() != channel)
            throw conflict("PAYMENT_CHANNEL_LOCKED", "请继续使用订单已选的付款方式");
        if (order.paymentChannel() == null) {
            jdbc.update("update credit_recharge_orders set payment_channel = ?, payment_settings_revision = ? where id = ?",
                    channel.name(), settingsRevision, id);
            order = findById(id);
        } else {
            settingsRevision = paymentSettingsRevision(id);
        }
        String code = channel == PaymentChannel.WECHAT ? jdbc.queryForObject("""
                select case when wechat_code_issued_at > now() - interval '90 minutes' then wechat_code_url end
                from credit_recharge_orders where id = ?
                """, String.class, id) : null;
        return new PaymentAttempt(order, settingsRevision, code);
    }

    public void rememberWechatCode(UUID id, String code) {
        jdbc.update("""
                update credit_recharge_orders set wechat_code_url = ?, wechat_code_issued_at = now()
                where id = ? and status = 'PENDING_PAYMENT'
                """, code, id);
    }

    @Transactional
    public Order confirmOnlinePayment(UUID id, PaymentChannel channel, long settingsRevision, int amountCents, String reference) {
        var order = lock(id);
        if (order.paymentChannel() != channel || order.amountCents() != amountCents || paymentSettingsRevision(id) != settingsRevision)
            throw conflict("PAYMENT_ORDER_MISMATCH", "收款渠道或金额与订单不符");
        if ("PAID".equals(order.status()) && !java.util.Objects.equals(order.paymentReference(), reference))
            throw conflict("PAYMENT_REFERENCE_MISMATCH", "交易编号与已入账记录不符");
        return credit(order, reference);
    }

    private long paymentSettingsRevision(UUID id) {
        return jdbc.queryForObject("select payment_settings_revision from credit_recharge_orders where id = ?", Long.class, id);
    }

    private Order credit(Order order, String reference) {
        String paymentReference = reference == null ? "" : reference.trim();
        if (paymentReference.length() < 6 || paymentReference.length() > 160) throw invalid("请填写 6 至 160 字的收款凭证编号");
        UUID id = order.id();
        if ("PAID".equals(order.status())) {
            if (!java.util.Objects.equals(order.paymentReference(), paymentReference)) throw conflict("PAYMENT_REFERENCE_MISMATCH", "交易编号与已入账记录不符");
            return order;
        }
        if (!"PENDING_PAYMENT".equals(order.status())) throw new BusinessApiException(HttpStatus.CONFLICT, "ORDER_NOT_PENDING", "订单不在待支付状态");
        if (jdbc.queryForObject("select count(*) from credit_recharge_orders where payment_reference = ? and id <> ?", Integer.class, paymentReference, id) > 0)
            throw new BusinessApiException(HttpStatus.CONFLICT, "PAYMENT_REFERENCE_USED", "收款凭证编号已使用");
        jdbc.update("insert into personal_credit_accounts(user_id) values (?) on conflict (user_id) do nothing", order.userId());
        long balance = jdbc.queryForObject("select balance from personal_credit_accounts where user_id = ? for update", Long.class, order.userId());
        long units = Math.multiplyExact((long) order.credits(), 100L);
        long after = Math.addExact(balance, units);
        jdbc.update("update personal_credit_accounts set balance = ?, version = version + 1, updated_at = now() where user_id = ?", after, order.userId());
        jdbc.update("update credit_recharge_orders set status = 'PAID', payment_reference = ?, paid_at = now() where id = ?", paymentReference, id);
        jdbc.update("insert into personal_credit_ledger(user_id, delta, balance_after, event_type, note) values (?, ?, ?, 'RECHARGE', ?)",
                order.userId(), units, after, "充值订单 " + id);
        return findById(id);
    }

    private Order findByKey(UUID userId, String key) {
        return jdbc.query("select o.*, coalesce(u.email,u.phone) email from credit_recharge_orders o join auth_users u on u.id = o.user_id where o.user_id = ? and o.idempotency_key = ?", mapper, userId, key)
                .stream().findFirst().orElse(null);
    }
    private Order findById(UUID id) {
        return jdbc.query("select o.*, coalesce(u.email,u.phone) email from credit_recharge_orders o join auth_users u on u.id = o.user_id where o.id = ?", mapper, id)
                .stream().findFirst().orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "充值订单不存在"));
    }
    private Order lock(UUID id) {
        return jdbc.query("select o.*, coalesce(u.email,u.phone) email from credit_recharge_orders o join auth_users u on u.id = o.user_id where o.id = ? for update of o", mapper, id)
                .stream().findFirst().orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "充值订单不存在"));
    }
    private static void requireOwner(Order order, UUID userId) {
        if (!order.userId().equals(userId)) throw new BusinessApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "充值订单不存在");
    }
    private static BusinessApiException conflict(String code, String message) { return new BusinessApiException(HttpStatus.CONFLICT, code, message); }
    private static BusinessApiException invalid(String message) { return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message); }
}
