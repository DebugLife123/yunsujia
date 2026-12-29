create table saas_reseller_payout_accounts (
    reseller_id uuid primary key references reseller_partners(id) on delete restrict,
    account_holder varchar(120) not null,
    bank_name varchar(120) not null,
    account_last_four char(4) not null check (account_last_four ~ '^[0-9]{4}$'),
    contract_reference varchar(120) not null
);

create table saas_reseller_settlement_bills (
    id uuid primary key default gen_random_uuid(),
    reseller_id uuid not null references reseller_partners(id) on delete restrict,
    period_start date not null check (extract(day from period_start) = 1),
    accrued_cents bigint not null,
    payable_cents bigint not null check (payable_cents > 0),
    paid_cents bigint not null default 0 check (paid_cents >= 0 and paid_cents <= payable_cents),
    account_holder varchar(120) not null,
    bank_name varchar(120) not null,
    account_last_four char(4) not null check (account_last_four ~ '^[0-9]{4}$'),
    contract_reference varchar(120) not null,
    revision integer not null default 1 check (revision > 0),
    voided boolean not null default false,
    finance_actor uuid,
    finance_at timestamptz,
    manager_actor uuid,
    manager_at timestamptz,
    unique (reseller_id, period_start),
    unique (id, reseller_id, period_start),
    check ((finance_actor is null) = (finance_at is null)),
    check ((manager_actor is null) = (manager_at is null)),
    check (manager_actor is null or (finance_actor is not null and finance_actor <> manager_actor)),
    check (paid_cents = 0 or (manager_actor is not null and not voided))
);

create unique index saas_reseller_one_open_settlement_idx
    on saas_reseller_settlement_bills(reseller_id) where not voided and paid_cents < payable_cents;

alter table saas_reseller_settlement_payments
    add column bill_id uuid,
    add column bank_receipt_reference varchar(120),
    add constraint saas_settlement_payment_bill_fk
        foreign key (bill_id, reseller_id, period_start)
        references saas_reseller_settlement_bills(id, reseller_id, period_start) on delete restrict,
    add constraint saas_settlement_payment_receipt_check check (
        (bill_id is null and bank_receipt_reference is null)
        or (bill_id is not null and bank_receipt_reference is not null and length(trim(bank_receipt_reference)) > 0)
    );

create unique index saas_settlement_bank_receipt_unique_idx
    on saas_reseller_settlement_payments(bank_receipt_reference) where bill_id is not null;
create index saas_settlement_payment_bill_idx
    on saas_reseller_settlement_payments(bill_id) where bill_id is not null;
