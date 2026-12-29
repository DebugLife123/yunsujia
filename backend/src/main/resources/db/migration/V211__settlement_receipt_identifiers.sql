-- Preserve the bank reference as the original primary key. Never expose it in the portal.
alter table saas_reseller_settlement_payments
    add column receipt_id uuid not null default gen_random_uuid() unique;
