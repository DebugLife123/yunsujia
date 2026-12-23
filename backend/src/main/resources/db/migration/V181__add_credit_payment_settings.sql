create table credit_payment_settings (
    revision bigint primary key check (revision >= 0),
    preferences jsonb not null,
    credentials text,
    updated_by uuid,
    updated_at timestamptz not null default now()
);

insert into credit_payment_settings (revision, preferences) values (0, '{}');

alter table credit_recharge_orders
    add column payment_settings_revision bigint references credit_payment_settings(revision);

update credit_recharge_orders set payment_settings_revision = 0 where payment_channel is not null;

alter table credit_recharge_orders add constraint credit_recharge_payment_settings_check
    check ((payment_channel is null) = (payment_settings_revision is null));
