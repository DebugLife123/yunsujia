alter table saas_orders
    add column payment_settings_revision bigint,
    add column checkout_expires_at timestamptz,
    add column wechat_code_url text,
    add column wechat_code_issued_at timestamptz;

create index saas_orders_checkout_expiry_idx on saas_orders(status, checkout_expires_at)
    where status = 'PENDING' and payment_channel in ('WECHAT', 'ALIPAY');
