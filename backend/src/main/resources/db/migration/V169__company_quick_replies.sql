create table company_quick_replies (
    company_id uuid primary key references auth_companies(id) on delete cascade,
    replies text[] not null,
    version integer not null default 1,
    updated_at timestamptz not null default now(),
    constraint company_quick_replies_limit check (cardinality(replies) <= 20)
);
