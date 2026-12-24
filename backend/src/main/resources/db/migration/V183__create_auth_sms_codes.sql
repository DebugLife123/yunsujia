create table auth_sms_codes (
    id uuid primary key,
    phone varchar(32) not null,
    purpose varchar(20) not null,
    code_hash varchar(100) not null,
    expires_at timestamptz not null,
    attempts integer not null default 0,
    consumed_at timestamptz,
    created_at timestamptz not null default now(),
    send_ip varchar(64),
    provider_request_id varchar(128)
);

create index auth_sms_codes_phone_purpose_created_idx
    on auth_sms_codes (phone, purpose, created_at desc);
create index auth_sms_codes_created_at_idx
    on auth_sms_codes (created_at);
