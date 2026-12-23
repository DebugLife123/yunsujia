alter table ai_studio_admin_settings
    add column generation_credit_cost integer not null default 100
        check (generation_credit_cost between 0 and 100000);
