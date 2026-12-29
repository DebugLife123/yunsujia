alter table credit_recharge_orders
    add column registered_province_snapshot varchar(40),
    add column registered_city_snapshot varchar(60),
    add column province_reseller_snapshot uuid references reseller_partners(id) on delete restrict,
    add column city_reseller_snapshot uuid references reseller_partners(id) on delete restrict;

update credit_recharge_orders o
set registered_province_snapshot = u.registered_province,
    registered_city_snapshot = u.registered_city
from auth_users u
where u.id = o.user_id and u.registered_province is not null;

create table credit_recharge_revenue_shares (
    order_id uuid primary key references credit_recharge_orders(id) on delete restrict,
    province varchar(40),
    city varchar(60),
    province_reseller_id uuid references reseller_partners(id) on delete restrict,
    city_reseller_id uuid references reseller_partners(id) on delete restrict,
    province_rate smallint not null check (province_rate between 0 and 100),
    city_rate smallint not null check (city_rate between 0 and 100),
    province_share_cents bigint not null check (province_share_cents >= 0),
    city_share_cents bigint not null check (city_share_cents >= 0),
    headquarters_share_cents bigint not null check (headquarters_share_cents >= 0),
    policy_id uuid not null references saas_revenue_policies(id) on delete restrict,
    allocated_at timestamptz not null default statement_timestamp(),
    check (province_rate + city_rate <= 100),
    check ((province_reseller_id is null and province_rate = 0 and province_share_cents = 0) or province_reseller_id is not null),
    check ((city_reseller_id is null and city_rate = 0 and city_share_cents = 0) or city_reseller_id is not null)
);

create index credit_recharge_revenue_province_idx
    on credit_recharge_revenue_shares(province_reseller_id, order_id) where province_reseller_id is not null;
create index credit_recharge_revenue_city_idx
    on credit_recharge_revenue_shares(city_reseller_id, order_id) where city_reseller_id is not null;

create or replace view saas_order_revenue_events as
select order_id, received_on as entry_on, 'RECEIPT'::varchar(8) as kind, amount_cents
from saas_order_receipts
union all
select order_id, refund_on, 'REFUND'::varchar(8), -amount_cents
from saas_order_receipts where refund_on is not null
union all
select id, (paid_at at time zone 'Asia/Shanghai')::date, 'RECEIPT'::varchar(8), amount_cents
from credit_recharge_orders where status = 'PAID' and paid_at is not null;
