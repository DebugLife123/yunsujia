alter table credit_recharge_orders
    add column company_id uuid references auth_companies(id),
    add column company_name_snapshot text,
    add constraint company_recharge_manual check (company_id is null or payment_channel is null);
create index company_recharge_history on credit_recharge_orders(company_id,created_at desc) where company_id is not null;

create table company_credit_accounts (
    company_id uuid primary key references auth_companies(id),
    balance bigint not null default 0 check (balance >= 0)
);
create table company_credit_ledger (
    id bigint generated always as identity primary key,
    company_id uuid not null references company_credit_accounts(company_id),
    delta bigint not null check (delta <> 0),
    balance_after bigint not null check (balance_after >= 0),
    kind text not null check (kind in ('RECHARGE','GENERATION_RESERVE','GENERATION_REFUND')),
    reference_id uuid not null,
    created_at timestamptz not null default statement_timestamp(),
    check ((kind = 'GENERATION_RESERVE') = (delta < 0))
);
create index company_credit_history on company_credit_ledger(company_id,id desc);
create unique index company_credit_once on company_credit_ledger(reference_id) where kind = 'RECHARGE';

alter table saas_usage_ledger
    add column extra_units bigint not null default 0 check (extra_units between 0 and units),
    add column extra_credits bigint not null default 0 check (extra_credits >= 0);
