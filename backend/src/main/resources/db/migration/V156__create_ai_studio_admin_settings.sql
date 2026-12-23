create table ai_studio_admin_settings (
    id integer primary key check (id = 1),
    provider varchar(80) not null default 'openai-compatible',
    base_url varchar(1000) not null default 'https://api.openai.com/v1',
    model varchar(200) not null default '',
    encrypted_api_key text,
    templates_json jsonb not null default '[]'::jsonb,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth_users(id)
);

insert into ai_studio_admin_settings(id) values (1);

create table ai_studio_template_assets (
    id uuid primary key,
    file_name varchar(255) not null,
    object_key varchar(500) not null unique,
    media_type varchar(100) not null,
    created_at timestamp with time zone not null default now()
);
