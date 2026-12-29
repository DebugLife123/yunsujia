create table reseller_monthly_targets (
    reseller_id uuid not null references reseller_partners(id),
    period_start date not null check (extract(day from period_start) = 1),
    registrations integer check (registrations > 0),
    certified integer check (certified > 0),
    paying_companies integer check (paying_companies > 0),
    revision integer not null check (revision > 0),
    updated_by uuid not null,
    updated_at timestamptz not null default statement_timestamp(),
    primary key (reseller_id, period_start)
);
