alter table platform_contact_settings
    add column credit_recharge_rate integer not null default 10
        check (credit_recharge_rate between 1 and 10000);
