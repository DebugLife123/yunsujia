create table saas_revenue_policies (
    id uuid primary key default gen_random_uuid(),
    version integer not null unique check (version > 0),
    status varchar(12) not null check (status in ('DRAFT', 'ACTIVE', 'ARCHIVED')),
    province_only_rate smallint not null check (province_only_rate between 0 and 100),
    province_with_city_rate smallint not null check (province_with_city_rate between 0 and 100),
    city_rate smallint not null check (city_rate between 0 and 100),
    decision_status varchar(20) not null default 'PENDING_CONFIRMATION'
        check (decision_status in ('PENDING_CONFIRMATION', 'CONFIRMED')),
    decision_note varchar(500) not null default '',
    created_by uuid not null,
    created_at timestamptz not null default statement_timestamp(),
    updated_at timestamptz not null default statement_timestamp(),
    activated_at timestamptz,
    check (province_with_city_rate + city_rate <= 100),
    check (version = 1 or status = 'DRAFT' or decision_status = 'CONFIRMED'),
    check ((status = 'DRAFT' and activated_at is null)
        or (status in ('ACTIVE', 'ARCHIVED') and activated_at is not null))
);

create unique index saas_revenue_policy_one_active_idx
    on saas_revenue_policies(status) where status = 'ACTIVE';
create unique index saas_revenue_policy_one_draft_idx
    on saas_revenue_policies(status) where status = 'DRAFT';

insert into saas_revenue_policies(id, version, status, province_only_rate, province_with_city_rate, city_rate,
                                  decision_status, decision_note, created_by, activated_at)
values ('99000000-0000-4000-8000-000000000001', 1, 'ACTIVE', 48, 10, 38,
        'PENDING_CONFIRMATION', '沿用已有分益口径，等待甲方确认。',
        '00000000-0000-4000-8000-000000000000', statement_timestamp());

alter table saas_order_revenue_shares
    drop constraint saas_order_revenue_shares_check,
    drop constraint saas_order_revenue_shares_headquarters_share_cents_check,
    add column policy_id uuid references saas_revenue_policies(id) on delete restrict,
    add constraint saas_order_revenue_shares_rates_check check (
        province_rate between 0 and 100 and city_rate between 0 and 100
        and province_rate + city_rate <= 100
        and headquarters_share_cents >= 0
        and ((city_reseller_id is null and city_rate = 0 and city_share_cents = 0)
            or city_reseller_id is not null)
    );

update saas_order_revenue_shares
set policy_id = '99000000-0000-4000-8000-000000000001';

alter table saas_order_revenue_shares alter column policy_id set not null;
