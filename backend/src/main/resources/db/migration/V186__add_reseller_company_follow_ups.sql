create table reseller_company_follow_ups (
    reseller_id uuid not null references reseller_partners(id) on delete cascade,
    company_id uuid not null references auth_companies(id) on delete cascade,
    id uuid not null,
    sequence_number bigint generated always as identity,
    status varchar(24) not null check (status in ('TO_CONTACT', 'CONTACTED', 'AWAITING_CONFIRMATION')),
    note varchar(2000) not null check (length(trim(note)) > 0),
    next_contact_on date,
    created_at timestamptz not null default statement_timestamp(),
    primary key (reseller_id, company_id, id)
);

create index reseller_company_follow_ups_latest_idx
    on reseller_company_follow_ups(reseller_id, company_id, sequence_number desc);

create index reseller_company_follow_ups_company_idx
    on reseller_company_follow_ups(company_id);
