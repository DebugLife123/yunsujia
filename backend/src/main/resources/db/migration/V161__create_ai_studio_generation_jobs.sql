create table ai_studio_generation_jobs (
    id uuid primary key,
    session_id uuid not null references ai_studio_sessions(id) on delete cascade,
    payload_json jsonb not null,
    message_index integer not null check (message_index >= 0),
    status text not null check (status in ('queued', 'running', 'succeeded', 'failed')),
    version integer not null default 1,
    error text,
    lease_until timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index ai_studio_generation_jobs_one_active
    on ai_studio_generation_jobs(session_id) where status in ('queued', 'running');

create index ai_studio_generation_jobs_session
    on ai_studio_generation_jobs(session_id, created_at, id);

create index ai_studio_generation_jobs_queue
    on ai_studio_generation_jobs(created_at, id) where status = 'queued';
