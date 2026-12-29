-- Preserve each formal subscription's expiry before the next extension overwrites it.
create table saas_subscription_terms (
    id bigint generated always as identity primary key,
    subscription_id uuid not null references company_subscriptions(id) on delete cascade,
    order_id uuid unique references saas_orders(id) on delete cascade,
    activated_at timestamptz,
    expires_at timestamptz not null,
    check ((order_id is null) = (activated_at is null)),
    check (activated_at is null or activated_at < expires_at)
);
create index saas_terms_by_subscription on saas_subscription_terms(subscription_id, expires_at, id);
create index saas_terms_expiry on saas_subscription_terms(expires_at);

-- Older renewals did not store term boundaries. Keep only a verified last expiry.
-- A sandbox purchase can also have extended the current expiry.
insert into saas_subscription_terms(subscription_id,expires_at)
select s.id,s.expires_at
from company_subscriptions s
join saas_plans p on p.id=s.plan_id
join auth_companies c on c.id=s.company_id
join lateral (
    select o.payment_channel from saas_orders o
    where o.company_id=s.company_id and o.order_type='SUBSCRIPTION'
      and (o.status='ACTIVATED' or (o.payment_channel='SANDBOX' and o.status='PAID'))
    order by coalesce(o.reviewed_at,o.paid_at,o.updated_at) desc,o.id desc limit 1
) last_term on last_term.payment_channel<>'SANDBOX'
where not c.is_demo and p.code<>'TRIAL' and s.status not in ('TRIALING','CANCELLED');

create table saas_term_tracking (
    singleton boolean primary key default true check(singleton),
    started_at timestamptz not null default statement_timestamp()
);
insert into saas_term_tracking default values;
