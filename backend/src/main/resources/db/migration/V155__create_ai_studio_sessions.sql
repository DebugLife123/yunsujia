create table ai_studio_sessions (
    id uuid primary key,
    owner_id uuid not null references auth_users(id),
    payload_json jsonb not null,
    created_at timestamp with time zone not null,
    updated_at timestamp with time zone not null
);

create index ai_studio_sessions_owner_updated_idx
    on ai_studio_sessions(owner_id, updated_at desc, id);
