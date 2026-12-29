create table saas_settlement_disputes (
    id uuid primary key default gen_random_uuid(),
    bill_id uuid not null references saas_reseller_settlement_bills(id),
    revision integer not null check (revision > 0),
    reason varchar(500) not null check (length(trim(reason)) > 0),
    evidence_note varchar(300),
    submitted_by uuid not null references auth_users(id),
    submitted_at timestamptz not null default statement_timestamp(),
    decision varchar(10) check (decision in ('ACCEPTED','REJECTED')),
    reply varchar(500),
    resolved_by uuid references auth_users(id),
    resolved_at timestamptz,
    unique (bill_id, revision),
    check ((decision is null and reply is null and resolved_by is null and resolved_at is null)
        or (decision is not null and reply is not null and length(trim(reply)) > 0 and resolved_by is not null and resolved_at is not null))
);
create unique index saas_settlement_open_dispute on saas_settlement_disputes(bill_id) where decision is null;
