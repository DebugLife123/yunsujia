package com.decoration.saas;

import java.math.BigDecimal;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
public class CompanyCreditService {
    private final JdbcTemplate jdbc;

    public CompanyCreditService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public record Entry(BigDecimal delta, BigDecimal balanceAfter, String kind, UUID referenceId, Instant createdAt) {}
    public record Purchase(UUID id, int credits, int amountCents, String status, Instant createdAt, String paymentChannel) {}
    public record Account(BigDecimal balance, BigDecimal purchased, BigDecimal spent, int creditsPerYuan, BigDecimal generationCost,
                          List<Entry> entries, List<Purchase> orders) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Account account(UUID company, boolean includeOrders) {
        var entries = jdbc.query("""
                select * from company_credit_ledger where company_id = ? order by id desc limit 50
                """, (rs, row) -> new Entry(CreditAmount.display(rs.getLong("delta")), CreditAmount.display(rs.getLong("balance_after")), rs.getString("kind"),
                rs.getObject("reference_id", UUID.class), rs.getTimestamp("created_at").toInstant()), company);
        var orders = includeOrders ? jdbc.query("""
                select id, credits, amount_cents, status, created_at, payment_channel from credit_recharge_orders
                where company_id = ? order by (status = 'PENDING_PAYMENT') desc, created_at desc limit 50
                """, (rs, row) -> new Purchase(rs.getObject(1, UUID.class), rs.getInt(2), rs.getInt(3),
                rs.getString(4), rs.getTimestamp(5).toInstant(), rs.getString(6)), company) : List.<Purchase>of();
        return jdbc.queryForObject("""
                select coalesce(a.balance,0), coalesce((select sum(delta) from company_credit_ledger
                    where company_id = ? and kind = 'RECHARGE'),0), s.credit_recharge_rate,
                    coalesce(s.company_extra_credit_cost,
                        (select generation_credit_cost::numeric from ai_studio_admin_settings order by id limit 1), 100)
                from platform_contact_settings s left join company_credit_accounts a on a.company_id = ? where s.id = 1
                """, (rs, row) -> new Account(CreditAmount.display(rs.getLong(1)), CreditAmount.display(rs.getLong(2)), CreditAmount.display(rs.getLong(2) - rs.getLong(1)),
                rs.getInt(3), CreditAmount.price(rs.getBigDecimal(4)), entries, orders), company, company);
    }

    // Called inside the order or generation transaction. Locking updates serialize all members of the company.
    static Long post(JdbcTemplate jdbc, UUID company, long delta, String kind, UUID reference) {
        if (delta == 0) return null;
        if (delta > 0) jdbc.update("insert into company_credit_accounts(company_id) values (?) on conflict do nothing", company);
        var balances = jdbc.queryForList("""
                update company_credit_accounts set balance = balance + ?
                where company_id = ? and balance + ? >= 0 returning balance
                """, Long.class, delta, company, delta);
        if (balances.isEmpty()) throw new BusinessApiException(HttpStatus.CONFLICT, "SUBSCRIPTION_LIMIT_REACHED",
                "套餐生图额度已用完，企业算力不足，请联系企业管理员充值或等待下一周期");
        return jdbc.queryForObject("""
                insert into company_credit_ledger(company_id, delta, balance_after, kind, reference_id) values (?, ?, ?, ?, ?)
                returning id
                """, Long.class, company, delta, balances.getFirst(), kind, reference);
    }
}
