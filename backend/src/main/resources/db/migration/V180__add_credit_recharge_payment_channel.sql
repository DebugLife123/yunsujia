alter table credit_recharge_orders
    add column payment_channel varchar(16) check (payment_channel in ('WECHAT', 'ALIPAY')),
    add column wechat_code_url text,
    add column wechat_code_issued_at timestamptz;
