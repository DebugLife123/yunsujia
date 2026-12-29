package com.decoration.saas;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasSettlementDtos.*;

// Write methods are called inside the settlement transaction, after locking reseller_partners.
final class SettlementChanges {
    private final JdbcTemplate db;
    private static final ObjectMapper JSON = new ObjectMapper();

    SettlementChanges(JdbcTemplate db) { this.db = db; }

    boolean pending(UUID partner) {
        return Boolean.TRUE.equals(db.queryForObject(
                "select exists(select 1 from saas_settlement_changes where reseller_id=? and decision is null)",
                Boolean.class, partner));
    }

    boolean archived(UUID partner) {
        return Boolean.TRUE.equals(db.queryForObject(
                "select exists(select 1 from saas_reseller_exits where reseller_id=? and state='CLOSED')",
                Boolean.class, partner));
    }

    List<ChangeTask> tasks() {
        return db.query("""
                select c.reseller_id,p.name,p.code,to_char(c.period_start,'YYYY-MM'),c.kind
                from saas_settlement_changes c join reseller_partners p on p.id=c.reseller_id
                where c.decision is null order by c.requested_at
                """, (rs,n) -> new ChangeTask(rs.getObject(1, UUID.class),rs.getString(2),rs.getString(3),
                rs.getString(4),rs.getString(5)));
    }

    List<Change> history(UUID partner, YearMonth month) {
        return db.query("""
                select * from saas_settlement_changes where reseller_id=?
                  and (decision is null or kind='ACCOUNT' or period_start=?)
                order by (decision is null) desc,requested_at desc,id desc limit 20
                """, (rs,n) -> new Change(rs.getObject("id",UUID.class),
                YearMonth.from(rs.getObject("period_start",LocalDate.class)).toString(),
                rs.getString("kind"),rs.getString("reason"),rs.getTimestamp("requested_at").toInstant(),
                account(rs.getString("previous_account")),account(rs.getString("proposed_account")),
                rs.getString("payment_reference"),rs.getObject("previous_cents",Long.class),
                rs.getObject("proposed_cents",Long.class),rs.getObject("revision",Integer.class),
                rs.getString("decision")==null ? null : Decision.valueOf(rs.getString("decision")),
                rs.getString("reply"),rs.getTimestamp("decided_at")==null ? null : rs.getTimestamp("decided_at").toInstant(),
                rs.getObject("requested_by",UUID.class)),partner,month.atDay(1));
    }

    AccountStatus status(UUID partner, PayoutAccount current, boolean locked) {
        String tail = current == null ? null : current.accountLastFour();
        return db.query("""
                select kind,proposed_account->>'accountLastFour' tail,decision,reply
                from saas_settlement_changes where reseller_id=? and (kind='ACCOUNT' or decision is null)
                order by (decision is null) desc,requested_at desc,id desc limit 1
                """, (rs,n) -> {
            boolean pending = rs.getString("decision")==null;
            return new AccountStatus(tail,tail!=null && !locked && !pending,pending ? rs.getString("kind") : null,
                    rs.getString("tail"),pending ? null : Decision.valueOf(rs.getString("decision")),rs.getString("reply"));
        },partner).stream().findFirst().orElse(new AccountStatus(tail,tail!=null && !locked,null,null,null,null));
    }

    UUID proposeAccount(UUID partner, YearMonth month, UUID actor, PayoutAccount current, PayoutAccount proposed, String reason) {
        return db.queryForObject("""
                insert into saas_settlement_changes(reseller_id,period_start,requested_by,kind,previous_account,proposed_account,reason)
                values (?,?,?,'ACCOUNT',?::jsonb,?::jsonb,?) returning id
                """,UUID.class,partner,month.atDay(1),actor,json(current),json(proposed),reason);
    }

    UUID proposePayment(UUID partner, YearMonth month, UUID actor, UUID bill, CorrectPayment request) {
        return db.queryForObject("""
                insert into saas_settlement_changes(reseller_id,period_start,requested_by,kind,bill_id,revision,
                    payment_reference,previous_cents,proposed_cents,reason)
                values (?,?,?,'PAYMENT',?,?,?,?,?,?) returning id
                """,UUID.class,partner,month.atDay(1),actor,bill,request.revision(),request.reference(),
                request.previousCents(),request.proposedCents(),request.reason().strip());
    }

    void decide(UUID actor, DecideChange request) {
        if (db.update("""
                update saas_settlement_changes set decision=?,reply=?,decided_at=statement_timestamp(),decided_by=?
                where id=? and decision is null and requested_by<>?
                """,request.decision().name(),request.reply().strip(),actor,request.id(),actor)!=1)
            throw new IllegalStateException("Settlement decision lost the partner lock");
    }

    private static PayoutAccount account(String text) {
        try { return text==null ? null : JSON.readValue(text,PayoutAccount.class); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Invalid account snapshot",e); }
    }

    private static String json(PayoutAccount account) {
        try { return account==null ? null : JSON.writeValueAsString(account); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Cannot store account snapshot",e); }
    }
}
