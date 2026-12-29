package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/admin/saas/finance-exceptions")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminFinanceExceptionsController {
    private final NamedParameterJdbcTemplate sql;
    private final SaasSettlementService settlements;

    public AdminFinanceExceptionsController(NamedParameterJdbcTemplate sql, SaasSettlementService settlements) {
        this.sql = sql;
        this.settlements = settlements;
    }

    public enum Filter { ALL, UNALLOCATED_RECEIPTS, MISSING_BANK_RECEIPTS, PENDING_SUBSCRIPTIONS,
                         PAYMENT_TIMEOUTS, PENDING_WITHDRAWALS, OPEN_SETTLEMENT_BILLS, REGION_HISTORY, HISTORY }
    public record Item(UUID id, String kind, String number, String name, LocalDate day, Long amountCents,
                       String reason, String reference, UUID resellerId, String month, String actor, Instant handledAt) {}
    public record Page(List<Item> items, boolean hasNext, boolean canUploadReceipt) {}

    // A withdrawal and its bill represent one outstanding amount. Include both classifications
    // for overview links, but return a single row in the combined queue.
    private static final String QUEUE = """
            select r.order_id id, 'PLAN' kind, o.order_no number, c.name, r.received_on as day, r.amount_cents,
                   case when not exists (select 1 from saas_revenue_policies where status='ACTIVE') then '未启用分成方案'
                        when v.order_id is not null then '已核实历史注册地，请预览确认分账'
                        when o.registered_province_snapshot is null then '请核对下单时的注册地区'
                        else '实收未分账，请核对分成方案' end reason,
                   r.reference, null::uuid reseller_id, null::text as month, null::text actor, null::timestamptz handled_at,
                   'UNALLOCATED_RECEIPTS' category, false open_bill
            from saas_order_receipts r join saas_orders o on o.id=r.order_id join auth_companies c on c.id=o.company_id
            left join saas_verified_order_regions v on v.order_id=o.id
            where not exists (select 1 from saas_order_revenue_shares s where s.order_id=r.order_id)
            union all
            select r.order_id, case when r.company_id is null then 'PERSONAL' else 'COMPANY' end,
                   r.order_id::text, coalesce(c.name,'个人用户'), (r.paid_at at time zone 'Asia/Shanghai')::date,
                   r.amount_cents, coalesce(r.blocker,'充值未分账，请核对分成方案'), o.payment_reference,
                   null,null,null,null,'UNALLOCATED_RECEIPTS',false
            from saas_recharge_review r join credit_recharge_orders o on o.id=r.order_id
            left join auth_companies c on c.id=r.company_id
            where r.allocated_at is null and r.paid_at is not null
            union all
            select t.receipt_id,'RECEIPT',t.bank_receipt_reference,p.name,t.paid_on,t.amount_cents,
                   '已登记汇款，缺少电子回单',t.reference,t.reseller_id,to_char(t.period_start,'YYYY-MM'),
                   null,null,'MISSING_BANK_RECEIPTS',false
            from saas_reseller_settlement_payments t join reseller_partners p on p.id=t.reseller_id
            where t.bill_id is not null and nullif(trim(t.receipt_file_name),'') is null
            union all
            select o.id,'UNRECEIPTED',o.order_no,o.name,(o.activated_at at time zone 'Asia/Shanghai')::date,
                   null,'人工套餐已开通，待核实并登记实收',null,null,null,null,null,'PENDING_SUBSCRIPTIONS',false
            from saas_unreceipted_manual_orders o
            union all
            select o.id,case when o.expired then 'TIMEOUT' else 'ORDER' end,o.order_no,c.name,
                   (o.created_at at time zone 'Asia/Shanghai')::date,nullif(o.amount_cents,0),
                   case when o.payment_channel='MANUAL' then '等待人工审核'
                        when o.expired then '支付超时，请核对商户流水'
                        when o.payment_settings_revision is null then '尚未发起支付' else '等待支付结果' end,
                   null,null,null,null,null,'PENDING_SUBSCRIPTIONS',false
            from (select *, payment_channel in ('WECHAT','ALIPAY') and payment_settings_revision is not null
                        and checkout_expires_at <= now() as expired from saas_orders where status='PENDING') o
            join auth_companies c on c.id=o.company_id
            union all
            select coalesce(w.id,b.id),case when d.id is not null then 'DISPUTE'
                        when w.id is not null then 'WITHDRAWAL' else 'BILL' end,
                   p.code,p.name,coalesce((w.requested_at at time zone 'Asia/Shanghai')::date,b.period_start+25),
                   case when w.id is null then b.payable_cents-b.paid_cents
                        else greatest(0,w.amount_cents-(coalesce(b.paid_cents,0)-w.paid_before_cents)) end,
                   case when d.id is not null then '代理提出异议，已暂停汇款'
                        when b.id is null then '提现待出账' when b.finance_actor is null then '等待财务复核'
                        when b.manager_actor is null then '等待经理审批'
                        when b.paid_cents>0 then '已部分汇款，显示剩余待汇金额' else '审批通过，待核对线下汇款' end,
                   null,p.id,to_char(coalesce(w.period_start,b.period_start),'YYYY-MM'),null,null,
                   case when w.id is null then 'OPEN_SETTLEMENT_BILLS' else 'PENDING_WITHDRAWALS' end,b.id is not null
            from (select * from saas_reseller_settlement_bills where not voided and paid_cents<payable_cents) b
            full join (select * from saas_reseller_withdrawals where closed_at is null) w
                on w.reseller_id=b.reseller_id and w.period_start=b.period_start
            join reseller_partners p on p.id=coalesce(w.reseller_id,b.reseller_id)
            left join saas_settlement_disputes d on d.bill_id=b.id and d.decision is null
            """;

    // Previously posted receipts must not re-enter the queue for new allocations.
    private static final String REGION_HISTORY = """
            select o.id,'PLAN' as kind,o.order_no as number,c.name,r.received_on as day,r.amount_cents,
                   '原分账缺少注册地，请核对历史凭证。已入账金额保持不变。' reason,
                   r.reference,null::uuid reseller_id,null::text as month,null::text actor,null::timestamptz handled_at,
                   'REGION_HISTORY' category,false open_bill
            from saas_order_revenue_shares s join saas_orders o on o.id=s.order_id
            join saas_order_receipts r on r.order_id=o.id join auth_companies c on c.id=o.company_id
            where s.province is null or s.city is null
            """;

    private static final String HISTORY = """
            select a.id,a.action kind,coalesce(o.order_no,p.code,a.target_id::text) number,
                   coalesce(c.name,p.name,case when a.target_type in ('SETTLEMENT_RUN','FINANCE_CHECK')
                       then '总部财务' else '个人用户' end) name,(a.created_at at time zone 'Asia/Shanghai')::date as day,
                   coalesce(r.amount_cents,t.amount_cents) amount_cents,coalesce(a.description,'') reason,
                   coalesce(r.reference,t.payment_reference) reference,p.id reseller_id,null::text as month,
                   coalesce(nullif(u.display_name,''),u.email,a.actor_id::text) actor,a.created_at handled_at,
                   'HISTORY' category,false open_bill
            from admin_audit_logs a left join auth_users u on u.id=a.actor_id
            left join saas_orders o on a.target_type='SAAS_ORDER' and o.id=a.target_id
            left join saas_order_receipts r on r.order_id=o.id
            left join credit_recharge_orders t on a.target_type='CREDIT_ORDER' and t.id=a.target_id
            left join auth_companies c on c.id=coalesce(o.company_id,t.company_id)
            left join reseller_partners p on a.target_type='RESELLER' and p.id=a.target_id
            where a.action in ('SAAS_ORDER_ACTIVATE','SAAS_ORDER_REJECT','SAAS_RECEIPT_RECORD','SAAS_REVENUE_ALLOCATE','CREDIT_REVENUE_ALLOCATE','SAAS_REGISTERED_REGION_SET',
                  'SAAS_SETTLEMENT_BILL_GENERATE','SAAS_SETTLEMENT_BILL_AUTO_GENERATE','SAAS_SETTLEMENT_BILL_REFRESH','SAAS_SETTLEMENT_BILL_VOID',
                  'SAAS_SETTLEMENT_RECEIPT_UPLOAD','SAAS_SETTLEMENT_FINANCE_REVIEW','SAAS_SETTLEMENT_MANAGER_CONFIRM',
                  'SAAS_SETTLEMENT_BATCH_RETRY','SAAS_FINANCE_CHECK',
                  'SAAS_SETTLEMENT_BANK_RECEIPT','SAAS_WITHDRAWAL_REJECT','SAAS_DISPUTE_ACCEPTED','SAAS_DISPUTE_REJECTED',
                  'SAAS_CHANGE_REQUEST','SAAS_CHANGE_ACCEPTED','SAAS_CHANGE_REJECTED')
            """;

    @GetMapping
    public ApiResponse<Page> list(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue="ALL") Filter filter,
            @RequestParam(defaultValue="") String q, @RequestParam(defaultValue="1") int page,
            @RequestParam(required=false) LocalDate from, @RequestParam(required=false) LocalDate to) {
        if (page < 1 || q.length() > 160 || (from != null && to != null && from.isAfter(to)))
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_FILTER", "请核对页码、关键词和日期范围");
        var params = new MapSqlParameterSource("filter",filter.name()).addValue("offset",(page-1L)*20);
        var source = switch (filter) {
            case HISTORY -> HISTORY;
            case REGION_HISTORY -> REGION_HISTORY;
            default -> QUEUE;
        };
        var query = new StringBuilder("select * from (").append(source)
                .append(") tasks where (:filter='ALL' or category=:filter or (:filter='OPEN_SETTLEMENT_BILLS' and open_bill)")
                .append(" or (:filter='PAYMENT_TIMEOUTS' and kind='TIMEOUT'))");
        if (from != null) { query.append(" and day>=:from"); params.addValue("from",from); }
        if (to != null) { query.append(" and day<=:to"); params.addValue("to",to); }
        if (!q.isBlank()) {
            query.append(" and strpos(lower(concat_ws(' ',id,number,name,reference,actor,reason,month)),lower(:query))>0");
            params.addValue("query",q.trim());
        }
        query.append(" order by handled_at desc nulls last,day desc,id,kind limit 21 offset :offset");
        var items = sql.query(query.toString(), params, (rs,row) -> {
            var at = rs.getTimestamp("handled_at");
            return new Item(rs.getObject("id",UUID.class),rs.getString("kind"),rs.getString("number"),
                    rs.getString("name"),rs.getObject("day",LocalDate.class),rs.getObject("amount_cents",Long.class),
                    rs.getString("reason"),rs.getString("reference"),rs.getObject("reseller_id",UUID.class),
                    rs.getString("month"),rs.getString("actor"),at == null ? null : at.toInstant());
        });
        return ApiResponse.success(new Page(items.stream().limit(20).toList(),items.size()>20,
                settlements.hasFinanceAccess(UUID.fromString(jwt.getSubject()))));
    }
}
