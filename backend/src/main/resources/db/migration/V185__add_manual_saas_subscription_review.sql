alter table saas_orders
    drop constraint saas_orders_status_check,
    drop constraint saas_orders_payment_channel_check,
    add constraint saas_orders_status_check
        check (status in ('PENDING', 'PAID', 'CANCELLED', 'ACTIVATED', 'REJECTED')),
    add constraint saas_orders_payment_channel_check
        check (payment_channel in ('MANUAL', 'SANDBOX', 'WECHAT', 'ALIPAY')),
    add column reviewed_at timestamptz,
    add column review_note varchar(500);

create unique index saas_orders_pending_manual_company_idx on saas_orders(company_id)
    where payment_channel = 'MANUAL' and status = 'PENDING';

create index saas_usage_ledger_generation_period_idx on saas_usage_ledger(subscription_id, created_at desc, id desc)
    where usage_type = 'AI_GENERATION';
