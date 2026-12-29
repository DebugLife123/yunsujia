-- The upgrade namespace adds eight characters to the accepted 120-character client key.
alter table saas_orders alter column idempotency_key type varchar(128);

-- Existing checkouts have already been sent under their original merchant order number.
alter table saas_orders add column merchant_order_no varchar(36) unique;
update saas_orders set merchant_order_no='SAAS'||replace(id::text,'-','')
where payment_channel in ('WECHAT','ALIPAY') and (payment_settings_revision is not null or status='ACTIVATED');

-- Online transactions accept references up to 160 characters, same as credit payments.
alter table saas_order_receipts alter column reference type varchar(160);
