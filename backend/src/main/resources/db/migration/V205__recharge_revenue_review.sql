-- V106 backfilled region names on old orders without recording the recipients.
-- V107 resolved pending checkouts. Preserve those and later frozen beneficiaries.
alter table credit_recharge_orders add column attribution_captured boolean not null default false;

update credit_recharge_orders
set attribution_captured = true
where registered_province_snapshot is not null and registered_city_snapshot is not null
    and (status = 'PENDING_PAYMENT' or province_reseller_snapshot is not null or city_reseller_snapshot is not null);

create or replace view saas_order_revenue_events as
select order_id, received_on as entry_on, 'RECEIPT'::varchar(8) as kind, amount_cents
from saas_order_receipts
union all
select order_id, refund_on, 'REFUND'::varchar(8), -amount_cents
from saas_order_receipts where refund_on is not null
union all
select id, (paid_at at time zone 'Asia/Shanghai')::date, 'RECEIPT'::varchar(8), amount_cents
from credit_recharge_orders where status = 'PAID' and paid_at is not null
    and payment_channel is distinct from 'SANDBOX';

-- Automatic posting and the administrator preview use the same amounts, rounded in cents.
create view saas_recharge_review as
with orders as (
    select o.id as order_id, o.amount_cents::bigint as amount_cents, o.company_id, o.paid_at,
           o.registered_province_snapshot as province, o.registered_city_snapshot as city,
           case when s.order_id is null then o.province_reseller_snapshot else s.province_reseller_id end province_id,
           case when s.order_id is null then o.city_reseller_snapshot else s.city_reseller_id end city_id,
           p.id as policy_id, p.version as policy_version, s.allocated_at,
           coalesce(s.province_rate, case when o.province_reseller_snapshot is null then 0
               when o.city_reseller_snapshot is null then p.province_only_rate else p.province_with_city_rate end) province_rate,
           coalesce(s.city_rate, case when o.city_reseller_snapshot is null then 0 else p.city_rate end) city_rate,
           s.province_share_cents, s.city_share_cents, s.headquarters_share_cents,
           case when o.paid_at is null or nullif(trim(o.payment_reference),'') is null then '缺少到账时间或收款凭证'
                when nullif(trim(o.registered_province_snapshot),'') is null or nullif(trim(o.registered_city_snapshot),'') is null
                    then '缺少下单地区，请总部核实'
                when s.order_id is not null and s.province_share_cents+s.city_share_cents+s.headquarters_share_cents<>o.amount_cents
                    then '已分成金额与实收不一致，请总部核账'
                when s.order_id is null and not o.attribution_captured then '历史订单缺少完整代理快照，请总部核实'
                when p.id is null then '未启用分成方案' end blocker
    from credit_recharge_orders o
    left join credit_recharge_revenue_shares s on s.order_id=o.id
    left join saas_revenue_policies p on p.id=coalesce(s.policy_id,(select id from saas_revenue_policies where status='ACTIVE'))
    where o.status='PAID' and o.payment_channel is distinct from 'SANDBOX'
), provincial as (
    select *, coalesce(province_share_cents,(amount_cents*province_rate+50)/100) province_cents from orders
), municipal as (
    select *, coalesce(city_share_cents,least(amount_cents-province_cents,(amount_cents*city_rate+50)/100)) city_cents
    from provincial
)
select m.*, coalesce(headquarters_share_cents,amount_cents-province_cents-city_cents) headquarters_cents,
       pr.name province_name, cr.name city_name
from municipal m left join reseller_partners pr on pr.id=m.province_id left join reseller_partners cr on cr.id=m.city_id;
