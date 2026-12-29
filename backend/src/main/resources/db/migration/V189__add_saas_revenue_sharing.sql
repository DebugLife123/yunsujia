alter table auth_companies
    add column registered_province varchar(40),
    add column registered_city varchar(60),
    add constraint auth_companies_registered_region_check
        check ((registered_province is null and registered_city is null)
            or (registered_province is not null and registered_city is not null
                and length(trim(registered_province)) > 0 and length(trim(registered_city)) > 0));

alter table reseller_partners
    add column revenue_province varchar(40),
    add column revenue_city varchar(60),
    add column receives_province_share boolean not null default false,
    add constraint reseller_partners_revenue_region_check
        check ((revenue_province is null and revenue_city is null and not receives_province_share)
            or (revenue_province is not null and length(trim(revenue_province)) > 0
                and (revenue_city is not null or receives_province_share)
                and (revenue_city is null or length(trim(revenue_city)) > 0)));

create unique index reseller_revenue_province_unique_idx
    on reseller_partners(revenue_province) where receives_province_share;
create unique index reseller_revenue_city_unique_idx
    on reseller_partners(revenue_province, revenue_city) where revenue_city is not null;

create table saas_order_receipts (
    order_id uuid primary key references saas_orders(id) on delete restrict,
    amount_cents bigint not null check (amount_cents > 0),
    received_on date not null,
    reference varchar(120) not null unique check (length(trim(reference)) > 0),
    recorded_at timestamptz not null default statement_timestamp(),
    refund_on date,
    refund_reference varchar(120) unique check (length(trim(refund_reference)) > 0),
    check ((refund_on is null) = (refund_reference is null)),
    check (refund_on is null or refund_on >= received_on)
);

create table saas_order_revenue_shares (
    order_id uuid primary key references saas_order_receipts(order_id) on delete restrict,
    province varchar(40) not null,
    city varchar(60) not null,
    province_reseller_id uuid not null references reseller_partners(id) on delete restrict,
    city_reseller_id uuid references reseller_partners(id) on delete restrict,
    province_rate smallint not null,
    city_rate smallint not null,
    province_share_cents bigint not null check (province_share_cents >= 0),
    city_share_cents bigint not null check (city_share_cents >= 0),
    headquarters_share_cents bigint not null check (headquarters_share_cents > 0),
    allocated_at timestamptz not null default statement_timestamp(),
    check ((province_rate = 48 and city_rate = 0 and city_reseller_id is null and city_share_cents = 0)
        or (province_rate = 10 and city_rate = 38 and city_reseller_id is not null))
);

create index saas_receipts_date_idx on saas_order_receipts(received_on, order_id);
create index saas_receipts_refund_date_idx on saas_order_receipts(refund_on, order_id) where refund_on is not null;
create index saas_revenue_province_reseller_idx on saas_order_revenue_shares(province_reseller_id, order_id);
create index saas_revenue_city_reseller_idx on saas_order_revenue_shares(city_reseller_id, order_id) where city_reseller_id is not null;

create table saas_reseller_settlement_payments (
    reseller_id uuid not null references reseller_partners(id) on delete restrict,
    period_start date not null check (extract(day from period_start) = 1),
    amount_cents bigint not null check (amount_cents > 0),
    paid_on date not null check (paid_on >= period_start),
    reference varchar(120) primary key check (length(trim(reference)) > 0),
    recorded_at timestamptz not null default statement_timestamp()
);

create index saas_reseller_settlements_period_idx
    on saas_reseller_settlement_payments(reseller_id, period_start, paid_on, reference);

create view saas_order_revenue_events as
select order_id, received_on as entry_on, 'RECEIPT'::varchar(8) as kind, amount_cents
from saas_order_receipts
union all
select order_id, refund_on, 'REFUND'::varchar(8), -amount_cents
from saas_order_receipts where refund_on is not null;
