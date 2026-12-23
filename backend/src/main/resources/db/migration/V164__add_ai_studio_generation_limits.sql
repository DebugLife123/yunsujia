alter table ai_studio_admin_settings
    add column daily_generation_limit integer not null default 20
        check (daily_generation_limit between 0 and 1000),
    add column concurrent_generation_limit integer not null default 2
        check (concurrent_generation_limit between 1 and 20);

create table ai_studio_generation_attempts (
    id bigint generated always as identity primary key,
    owner_id uuid not null references auth_users(id) on delete cascade,
    job_id uuid not null,
    created_at timestamptz not null default now()
);

create index ai_studio_generation_attempts_owner_day
    on ai_studio_generation_attempts(owner_id, created_at);
