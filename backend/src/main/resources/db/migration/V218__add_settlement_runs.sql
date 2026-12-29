create table saas_settlement_runs (
    id uuid primary key default gen_random_uuid(),
    period_start date not null check (extract(day from period_start) = 1),
    started_at timestamptz not null default statement_timestamp(),
    finished_at timestamptz,
    status varchar(20) not null check (status in ('RUNNING','COMPLETE','PARTIAL_FAILURE','BLOCKED')),
    automatic boolean not null,
    heartbeat timestamptz not null default clock_timestamp(),
    total_resellers integer not null default 0 check (total_resellers >= 0),
    generated_count integer not null default 0 check (generated_count >= 0),
    skipped_count integer not null default 0 check (skipped_count >= 0),
    failed_count integer not null default 0 check (failed_count >= 0),
    actor_id uuid references auth_users(id) on delete set null,
    message varchar(500)
);

create table saas_settlement_run_items (
    id uuid primary key default gen_random_uuid(),
    run_id uuid not null references saas_settlement_runs(id) on delete cascade,
    reseller_id uuid not null references reseller_partners(id) on delete restrict,
    status varchar(20) not null check (status in ('GENERATED','EXISTING','VOID','EMPTY','MISSING_ACCOUNT','BLOCKED','FAILED','INACTIVE')),
    reason varchar(500),
    bill_id uuid,
    started_at timestamptz not null default statement_timestamp(),
    finished_at timestamptz not null default statement_timestamp(),
    unique (run_id, reseller_id)
);

create index saas_settlement_runs_period_idx on saas_settlement_runs(period_start, started_at desc);
create index saas_settlement_run_items_run_idx on saas_settlement_run_items(run_id, status, reseller_id);

create unique index saas_one_running_batch on saas_settlement_runs(period_start) where status='RUNNING';

create table saas_finance_checks (
    id uuid primary key default gen_random_uuid(),
    checked_at timestamptz not null default statement_timestamp(),
    checked_on date not null,
    source varchar(12) not null check(source in ('DAILY','MONTHLY','MANUAL')),
    actor_id uuid,
    issue_count integer not null default 0,
    difference_cents bigint not null default 0
);
create unique index saas_finance_check_schedule on saas_finance_checks(checked_on,source) where source <> 'MANUAL';
-- Catch up once per closed period, even if the scheduler was offline on the 26th.
create unique index saas_finance_check_month on saas_finance_checks
    (date_trunc('month', (checked_on - 25)::timestamp)) where source='MONTHLY';
create index saas_finance_checks_time on saas_finance_checks(checked_at desc);
create table saas_finance_check_items (
    check_id uuid not null references saas_finance_checks(id) on delete cascade,
    target_id uuid not null,
    kind text not null,
    reference text not null,
    name text not null,
    event_day date not null,
    expected bigint not null,
    actual bigint not null,
    reason text not null,
    primary key(check_id,kind,target_id)
);

-- Compare original receipts with amounts and rates recorded at posting time.
-- Refunds are paid by headquarters and do not reverse reseller shares.
create view saas_finance_differences as
with receipts as (
    select r.order_id id, 'PLAN' source, o.order_no ref, c.name, r.received_on event_day, r.amount_cents amount,
           s.order_id posted, s.province_reseller_id pid, s.city_reseller_id cid,
           s.province_rate pr, s.city_rate cr, s.province_share_cents ps, s.city_share_cents cs, s.headquarters_share_cents hs
    from saas_order_receipts r join saas_orders o on o.id=r.order_id join auth_companies c on c.id=o.company_id
    left join saas_order_revenue_shares s on s.order_id=r.order_id
    where o.payment_channel is distinct from 'SANDBOX'
    union all
    select o.id, case when o.company_id is null then 'PERSONAL' else 'COMPANY' end, o.id::text, coalesce(c.name,'个人用户'),
           (o.paid_at at time zone 'Asia/Shanghai')::date, o.amount_cents, s.order_id, s.province_reseller_id, s.city_reseller_id,
           s.province_rate,s.city_rate,s.province_share_cents,s.city_share_cents,s.headquarters_share_cents
    from credit_recharge_orders o left join auth_companies c on c.id=o.company_id
    left join credit_recharge_revenue_shares s on s.order_id=o.id
    where o.status='PAID' and o.paid_at is not null and o.payment_channel is distinct from 'SANDBOX'
), earned as (
    select a.partner,sum(a.cents) total from receipts r
    cross join lateral (values(r.pid,r.ps),(r.cid,r.cs)) a(partner,cents)
    where a.partner is not null group by a.partner
), paid as (
    select reseller_id, sum(amount_cents) total, max(paid_on) last_paid
    from saas_reseller_settlement_payments group by reseller_id
)
select r.id target_id, r.source || case when r.posted is null then '_UNALLOCATED' else '_TOTAL' end kind,
       r.ref reference,r.name,r.event_day,r.amount expected,coalesce(r.ps+r.cs+r.hs,0) actual,
       case when r.posted is null then '实收未分账' else '分账合计与实收不一致' end reason
from receipts r where r.posted is null or r.amount<>r.ps+r.cs+r.hs
union all
select r.id, r.source || a.role_name,r.ref,r.name,r.event_day,a.expected,a.actual,a.reason
from receipts r cross join lateral (values
    ('_PROVINCE',(r.amount*r.pr+50)/100,r.ps,'省代金额与入账比例不符'),
    ('_CITY',least(r.amount-(r.amount*r.pr+50)/100,(r.amount*r.cr+50)/100),r.cs,'市代金额与入账比例不符')
) a(role_name,expected,actual,reason)
where r.amount=r.ps+r.cs+r.hs and a.expected<>a.actual
union all
select b.id,'BILL_TOTAL',p.code,p.name,b.period_start,b.paid_cents,coalesce(sum(t.amount_cents),0),'账单核销与登记汇款不符'
from saas_reseller_settlement_bills b join reseller_partners p on p.id=b.reseller_id
left join saas_reseller_settlement_payments t on t.bill_id=b.id
group by b.id,p.code,p.name having b.paid_cents<>coalesce(sum(t.amount_cents),0)
union all
select p.id,'OVERPAID',p.code,p.name,t.last_paid,coalesce(e.total,0),t.total,'累计汇款高于累计收益'
from paid t join reseller_partners p on p.id=t.reseller_id left join earned e on e.partner=p.id
where t.total>coalesce(e.total,0)
union all
select w.id,'WITHDRAWAL',p.code,p.name,w.period_start,w.amount_cents,b.payable_cents-w.paid_before_cents,'提现金额与申请时账单余额不符'
from saas_reseller_withdrawals w join reseller_partners p on p.id=w.reseller_id
join saas_reseller_settlement_bills b on b.reseller_id=w.reseller_id and b.period_start=w.period_start and not b.voided
where w.closed_at is null and w.amount_cents<>b.payable_cents-w.paid_before_cents
union all
select t.receipt_id,'MISSING_RECEIPT',t.reference,p.name,t.period_start,t.amount_cents,t.amount_cents,'缺少电子回单'
from saas_reseller_settlement_payments t join reseller_partners p on p.id=t.reseller_id
where t.bill_id is not null and nullif(trim(t.receipt_file_name),'') is null;
