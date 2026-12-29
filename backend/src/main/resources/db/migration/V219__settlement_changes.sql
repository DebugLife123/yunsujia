-- One active request per partner, serialized with the existing partner row lock.
create table saas_settlement_changes (
    id uuid primary key default gen_random_uuid(),
    reseller_id uuid not null references reseller_partners(id),
    period_start date not null check (extract(day from period_start)=1),
    kind varchar(12) not null check(kind in ('ACCOUNT','PAYMENT')),
    requested_by uuid not null references auth_users(id),
    requested_at timestamptz not null default statement_timestamp(),
    reason varchar(500) not null check(length(trim(reason))>0),
    previous_account jsonb,
    proposed_account jsonb,
    bill_id uuid,
    revision integer,
    payment_reference varchar(120) references saas_reseller_settlement_payments(reference),
    previous_cents bigint,
    proposed_cents bigint,
    decision varchar(10) check(decision in ('ACCEPTED','REJECTED')),
    reply varchar(500),
    decided_by uuid references auth_users(id),
    decided_at timestamptz,
    foreign key (bill_id,reseller_id,period_start) references saas_reseller_settlement_bills(id,reseller_id,period_start),
    check ((kind='ACCOUNT' and proposed_account is not null and payment_reference is null and bill_id is null
                and revision is null and previous_cents is null and proposed_cents is null)
        or (kind='PAYMENT' and previous_account is null and proposed_account is null and bill_id is not null
                and revision is not null and payment_reference is not null and previous_cents is not null
                and proposed_cents is not null and previous_cents>0 and proposed_cents>0 and proposed_cents<>previous_cents)),
    check ((decision is null and reply is null and decided_by is null and decided_at is null)
        or (decision is not null and reply is not null and length(trim(reply))>0
            and decided_by is not null and requested_by<>decided_by and decided_at is not null))
);
create unique index saas_one_pending_change on saas_settlement_changes(reseller_id) where decision is null;
create index saas_change_history on saas_settlement_changes(reseller_id,requested_at desc);
