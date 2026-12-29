package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.DataClassRowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
public class ResellerExitService {
    private final JdbcTemplate db;
    private final ResellerService partners;
    private final SaasRevenueService revenue;
    private final SaasSettlementService settlements;
    private final AdminAuditLogService audit;

    public ResellerExitService(JdbcTemplate db, ResellerService partners, SaasRevenueService revenue,
                               SaasSettlementService settlements, AdminAuditLogService audit) {
        this.db=db;
        this.partners=partners;
        this.revenue=revenue;
        this.settlements=settlements;
        this.audit=audit;
    }

    public enum Action { APPROVE, REJECT, TRANSFER, HOLD, STATEMENT, CLOSE }
    public record Start(@NotBlank @Size(max=300) String reason, boolean expiry) {}
    public record Change(@NotNull Action action, @Positive int revision, @NotBlank @Size(max=300) String reason,
                         List<Item> preview) {}
    public record Item(String kind, UUID id, String name, String city, int revision, UUID targetId, String targetName) {}
    public record Entry(UUID id, UUID resellerId, String origin, String state, int revision, Instant createdAt,
                        Instant updatedAt, boolean supplement) {}
    public record Event(UUID exitId, int revision, String action, String reason, int companies, int leads,
                        long earnedCents, long paidCents, Instant happenedAt) {}
    public record Counts(int territories, int contracts, int drafts, int companies, int leads, int reminders,
                         int renewals, int orders, int recharges, int unallocated, int withdrawals,
                         int bills, int disputes, int receipts) {}
    public record Checklist(Entry current, Counts counts, List<Item> preview, List<Event> history,
                            long earnedCents, long paidCents, long balanceCents, long availableCents, String month) {}

    private static final String ENTRIES = """
            select e.*, exists(select 1 from saas_exit_supplements x where x.id=e.id) supplement
            from saas_reseller_exits e
            """;

    public List<Entry> list() {
        return db.query(ENTRIES+"order by e.updated_at desc",new DataClassRowMapper<>(Entry.class));
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Checklist checklist(UUID partner, boolean admin) {
        if (db.queryForList("select id from reseller_partners where id=?",UUID.class,partner).isEmpty())
            throw new BusinessApiException(HttpStatus.NOT_FOUND,"RESELLER_NOT_FOUND","代理不存在");
        var current=db.query(ENTRIES+"where e.reseller_id=? order by e.created_at desc limit 1",
                new DataClassRowMapper<>(Entry.class),partner).stream().findFirst().orElse(null);
        var history=db.query("""
                select a.* from saas_exit_events a join saas_reseller_exits e on a.exit_id=e.id
                where e.reseller_id=? order by e.created_at desc,a.revision desc
                """,new DataClassRowMapper<>(Event.class),partner);
        var counts=db.queryForObject("""
                with owner as (select id p,(now() at time zone 'Asia/Shanghai')::date today
                    from reseller_partners where id=?),
                orders as (select o.* from saas_orders o join auth_companies c on c.id=o.company_id,owner
                    where not c.is_demo and o.payment_channel is distinct from 'SANDBOX'
                      and p in(o.reseller_id,o.city_reseller_snapshot,o.province_reseller_snapshot)),
                credits as (select o.* from credit_recharge_orders o,owner
                    where o.payment_channel is distinct from 'SANDBOX'
                      and p in(o.city_reseller_snapshot,o.province_reseller_snapshot))
                select
                  (select count(*) from reseller_territories where reseller_id=p
                     and (effective_until is null or effective_until>=today)) territories,
                  (select count(*) from saas_reseller_contracts where reseller_id=p and state='SIGNED') contracts,
                  (select count(*) from saas_reseller_contracts where reseller_id=p and state in ('DRAFT','PENDING')) drafts,
                  (select count(*) from company_reseller_links where reseller_id=p) companies,
                  (select count(*) from saas_sales_leads where reseller_id=p) leads,
                  (select count(*) from saas_city_management where p in(province_id,city_id)
                     and kind<>'NOTE' and decision is null) reminders,
                  (select count(*) from orders where status='PENDING' and reseller_id=p) renewals,
                  (select count(*) from orders o where status='PENDING' or (status in ('ACTIVATED','PAID')
                      and not exists(select 1 from saas_order_receipts r where r.order_id=o.id))) orders,
                  (select count(*) from credits where status='PENDING_PAYMENT') recharges,
                  (select count(*) from orders o join saas_order_receipts r on o.id=r.order_id
                      where not exists(select 1 from saas_order_revenue_shares s where s.order_id=o.id))
                    + (select count(*) from credits o where status='PAID' and not exists(
                        select 1 from credit_recharge_revenue_shares s where s.order_id=o.id)) unallocated,
                  (select count(*) from saas_reseller_withdrawals where reseller_id=p and closed_at is null) withdrawals,
                  (select count(*) from saas_reseller_settlement_bills where reseller_id=p
                     and not voided and paid_cents<payable_cents) bills,
                  (select count(*) from saas_settlement_disputes d join saas_reseller_settlement_bills b on b.id=d.bill_id
                     where b.reseller_id=p and d.decision is null) disputes,
                  (select count(*) from saas_reseller_settlement_payments a join saas_reseller_exits e using(reseller_id)
                     where a.reseller_id=p and e.state<>'REJECTED' and a.recorded_at>=e.created_at
                       and a.receipt_object_key is null) receipts
                from owner
                """,new DataClassRowMapper<>(Counts.class),partner);
        var wallet=settlements.partnerWallet(partner);
        return new Checklist(current,counts,admin ? preview(partner) : List.of(),history,wallet.earnedCents(),
                wallet.paidCents(),wallet.balanceCents(),wallet.availableCents(),wallet.month());
    }

    private List<Item> preview(UUID partner) {
        return db.query("""
                select 'COMPANY' kind,c.id,c.name,c.registered_city city,c.service_revision revision,
                    sc.reseller_id target_id,r.name target_name
                from company_reseller_links l join auth_companies c on c.id=l.company_id
                left join saas_service_cities sc on sc.city_code=c.registered_city_code
                    and sc.province_code=c.registered_province_code and sc.reseller_id<>l.reseller_id
                left join reseller_partners r on r.id=sc.reseller_id where l.reseller_id=?
                union all
                select 'LEAD',l.id,l.name,c.name,l.revision,sc.reseller_id,r.name
                from saas_sales_leads l join saas_regions c on c.code=l.city_code
                left join company_reseller_links link on link.company_id=l.company_id
                left join auth_companies co on co.id=l.company_id
                left join saas_service_cities sc on sc.city_code=l.city_code and sc.reseller_id<>l.reseller_id
                    and (l.company_id is null or (co.registered_city_code=l.city_code
                        and link.reseller_id in (l.reseller_id,sc.reseller_id)))
                left join reseller_partners r on r.id=sc.reseller_id where l.reseller_id=?
                order by kind,id
                """,new DataClassRowMapper<>(Item.class),partner,partner);
    }

    private void lock(UUID partner) {
        revenue.lockTerritorySchedule();
        if (db.queryForList("select id from reseller_partners where id=? for no key update",UUID.class,partner).isEmpty())
            throw conflict("代理不存在");
    }

    @Transactional
    public UUID start(UUID partner, UUID actor, Start input, boolean admin) {
        lock(partner);
        var data=checklist(partner,false);
        if (data.current()!=null && !data.current().state().equals("REJECTED")) throw conflict("已有退出记录，请刷新");
        if (input.expiry() && (!admin || data.counts().contracts()==0 || data.counts().territories()>0))
            throw conflict("请确认全部已签合同和辖区均已结束");
        var id=UUID.randomUUID();
        db.update("insert into saas_reseller_exits(id,reseller_id,origin) values(?,?,?)",id,partner,
                admin ? input.expiry() ? "EXPIRY" : "HQ" : "AGENT");
        record(id,1,actor,"REQUEST",input.reason(),data);
        return id;
    }

    @Transactional
    public UUID change(UUID id, UUID actor, Change input) {
        var partner=db.queryForList("select reseller_id from saas_reseller_exits where id=?",UUID.class,id)
                .stream().findFirst().orElseThrow(ResellerExitService::stale);
        lock(partner);
        var data=checklist(partner,true);
        var entry=data.current();
        if (entry==null || !entry.id().equals(id) || entry.revision()!=input.revision()) throw stale();
        var c=data.counts();
        var state=entry.state();
        var next=switch (input.action()) {
            case REJECT -> {
                if (!state.equals("PENDING")) throw stale();
                yield "REJECTED";
            }
            case APPROVE -> {
                if (!state.equals("PENDING")) throw stale();
                if (c.territories()+c.drafts()>0) throw conflict("请先处理草稿、待签合同及现有和未来辖区，最后有效日次日方可批准");
                if (c.renewals()>0) throw conflict("请先处理代理提交的待审续费订单");
                yield "APPROVED";
            }
            case TRANSFER, HOLD -> {
                if (!state.equals("APPROVED") || data.preview().isEmpty() || !data.preview().equals(input.preview())) throw stale();
                for (var item:data.preview()) handover(item,partner,actor,input);
                yield "APPROVED";
            }
            case STATEMENT -> {
                if (!(state.equals("APPROVED") || state.equals("SETTLING") || state.equals("CLOSED"))) throw stale();
                if (c.companies()+c.leads()+c.territories()+c.drafts()>0) throw conflict("请先完成全部业务交接");
                if (c.orders()+c.recharges()+c.unallocated()>0) throw conflict("请先核实未完结订单和待分账实收");
                var previous=latestStatement(data);
                if (previous!=null && previous.earnedCents()==data.earnedCents()) throw conflict("收益未变，无需重复出单");
                yield "SETTLING";
            }
            case CLOSE -> {
                if (!state.equals("SETTLING")) throw stale();
                if (Boolean.TRUE.equals(db.queryForObject(
                        "select exists(select 1 from saas_settlement_changes where reseller_id=? and decision is null)",
                        Boolean.class,partner))) throw conflict("还有待审核的收款账户或汇款更正申请");
                var previous=latestStatement(data);
                if (previous==null || previous.earnedCents()!=data.earnedCents()) throw conflict("收益已变动，请先生成补充结算单");
                if (c.territories()+c.drafts()+c.companies()+c.leads()+c.orders()+c.recharges()+c.unallocated()
                        +c.withdrawals()+c.bills()+c.disputes()+c.receipts()>0 || data.balanceCents()!=0)
                    throw conflict("业务、订单、分成余额、提现、账单、异议或回单尚未核清");
                archive(partner);
                yield "CLOSED";
            }
        };
        db.update("update saas_reseller_exits set state=?,revision=revision+1,updated_at=statement_timestamp() where id=?",next,id);
        record(id,input.revision()+1,actor,input.action().name(),input.reason(),data);
        return id;
    }

    private static Event latestStatement(Checklist data) {
        return data.history().stream().filter(e->e.exitId().equals(data.current().id()) && e.action().equals("STATEMENT"))
                .findFirst().orElse(null);
    }

    private void handover(Item item, UUID partner, UUID actor, Change input) {
        var target=input.action()==Action.HOLD ? null : item.targetId();
        var note=input.reason().strip();
        if (item.kind().equals("COMPANY")) {
            if (target==null) partners.unassign(partner,item.id(),actor,item.revision(),note);
            else partners.assign(target,item.id(),null,actor,item.revision(),note);
            return;
        }
        if (db.update("""
                update saas_sales_leads set reseller_id=?,revision=revision+1
                where id=? and revision=? and reseller_id=?
                """,target,item.id(),item.revision(),partner)!=1) throw stale();
        db.update("""
                insert into saas_lead_events(lead_id,revision,actor_id,reseller_id,action,stage,note,next_on)
                select id,revision,?,reseller_id,?,case when company_id is null then stage else 'REGISTERED' end,?,next_on
                from saas_sales_leads where id=?
                """,actor,target==null?"RELEASE":"ASSIGN",note,item.id());
    }

    private void archive(UUID partner) {
        var user=db.queryForObject("update reseller_partners set status='SUSPENDED',updated_at=now() where id=? returning owner_user_id",
                UUID.class,partner);
        if (user!=null && db.update("""
                update auth_users set account_status='DISABLED',account_status_changed_at=now()
                where id=? and role='RESELLER_ADMIN' and account_status<>'DELETED'
                """,user)>0)
            db.update("update auth_sessions set revoked_at=now() where user_id=? and revoked_at is null",user);
    }

    private void record(UUID id,int revision,UUID actor,String action,String reason,Checklist data) {
        db.update("""
                insert into saas_exit_events(exit_id,revision,actor_id,action,reason,companies,leads,earned_cents,paid_cents)
                values(?,?,?,?,?,?,?,?,?)
                """,id,revision,actor,action,reason.strip(),data.counts().companies(),data.counts().leads(),
                data.earnedCents(),data.paidCents());
        audit.record(actor,"RESELLER_EXIT_"+action,"RESELLER_EXIT",id,"代理退出第 "+revision+" 次操作，未付 "+data.balanceCents()+" 分");
    }

    private static BusinessApiException stale() { return conflict("退出记录或交接清单已变化，请刷新后重新确认"); }
    private static BusinessApiException conflict(String msg) { return new BusinessApiException(HttpStatus.CONFLICT,"RESELLER_EXIT_CONFLICT",msg); }
}
