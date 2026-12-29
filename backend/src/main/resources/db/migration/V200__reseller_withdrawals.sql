create table saas_reseller_withdrawals (
    id uuid primary key default gen_random_uuid(),
    reseller_id uuid not null references reseller_partners(id),
    request_key uuid not null,
    requested_by uuid not null references auth_users(id),
    requested_at timestamptz not null default statement_timestamp(),
    period_start date not null check (extract(day from period_start) = 1),
    amount_cents bigint not null check (amount_cents > 0),
    paid_before_cents bigint not null check (paid_before_cents >= 0),
    closed_at timestamptz,
    rejection_reason varchar(200),
    unique (reseller_id, request_key),
    check (rejection_reason is null or (closed_at is not null and length(trim(rejection_reason)) > 0))
);

create unique index saas_one_pending_withdrawal on saas_reseller_withdrawals(reseller_id)
    where closed_at is null;
create index saas_withdrawal_history on saas_reseller_withdrawals(reseller_id, requested_at desc);
