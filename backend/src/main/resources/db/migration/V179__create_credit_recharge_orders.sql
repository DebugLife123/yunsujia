create table credit_recharge_orders (
    id uuid primary key,
    user_id uuid not null references auth_users(id) on delete cascade,
    idempotency_key varchar(160) not null,
    credits integer not null check (credits > 0),
    credits_per_yuan integer not null check (credits_per_yuan > 0),
    amount_cents integer not null check (amount_cents > 0),
    status varchar(24) not null default 'PENDING_PAYMENT' check (status in ('PENDING_PAYMENT', 'PAID', 'CANCELLED')),
    payment_reference varchar(160),
    created_at timestamptz not null default now(),
    paid_at timestamptz,
    unique (user_id, idempotency_key)
);

create index credit_recharge_orders_user_created_idx on credit_recharge_orders(user_id, created_at desc);
create index credit_recharge_orders_status_created_idx on credit_recharge_orders(status, created_at desc);
create unique index credit_recharge_orders_payment_reference_idx on credit_recharge_orders(payment_reference) where payment_reference is not null;

alter table personal_credit_ledger drop constraint personal_credit_ledger_event_type_check;
alter table personal_credit_ledger add constraint personal_credit_ledger_event_type_check
    check (event_type in ('ADMIN_GRANT', 'SIGNUP_GRANT', 'GENERATION_RESERVE', 'GENERATION_REFUND', 'RECHARGE'));
