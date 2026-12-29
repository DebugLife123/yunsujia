alter table credit_recharge_orders
    drop constraint company_recharge_manual,
    add constraint company_recharge_real_channel
        check (company_id is null or payment_channel is null or payment_channel in ('WECHAT', 'ALIPAY'));
