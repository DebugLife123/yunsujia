alter table ai_studio_admin_settings
    add column chat_protocol varchar(40) not null default 'UNCONFIGURED',
    add column chat_model varchar(200) not null default '';
