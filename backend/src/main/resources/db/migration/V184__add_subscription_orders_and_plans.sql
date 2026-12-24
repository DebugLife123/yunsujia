alter table credit_recharge_orders
    add column order_kind varchar(24) not null default 'CREDIT_PACK'
        check (order_kind in ('CREDIT_PACK', 'SUBSCRIPTION')),
    add column plan_id varchar(24),
    add column plan_months integer,
    add constraint credit_recharge_subscription_fields_check
        check ((order_kind = 'SUBSCRIPTION' and plan_id is not null and plan_months is not null and plan_months > 0)
            or (order_kind = 'CREDIT_PACK' and plan_id is null and plan_months is null));

create table personal_subscriptions (
    user_id uuid primary key references auth_users(id) on delete cascade,
    plan_id varchar(24) not null check (plan_id in ('pro_month', 'pro_year')),
    status varchar(16) not null default 'ACTIVE' check (status in ('ACTIVE', 'EXPIRED')),
    started_at timestamptz not null,
    expires_at timestamptz not null,
    version integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (expires_at > started_at)
);

create index personal_subscriptions_expiry_idx on personal_subscriptions(expires_at);
