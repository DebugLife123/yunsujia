alter table auth_users
    alter column email drop not null;

alter table auth_users
    add column phone varchar(32);

create unique index auth_users_phone_idx
    on auth_users(regexp_replace(phone, '[^0-9+]', '', 'g'))
    where phone is not null;

alter table auth_users
    add constraint auth_users_identifier_check
        check (nullif(trim(email), '') is not null or nullif(trim(phone), '') is not null);
