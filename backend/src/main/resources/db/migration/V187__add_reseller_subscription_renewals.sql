alter table saas_orders
    add column reseller_id uuid references reseller_partners(id),
    add column reseller_code varchar(64),
    add column reseller_name varchar(160),
    add column company_confirmation varchar(500),
    add constraint saas_orders_reseller_renewal_check check (
        (reseller_id is null and reseller_code is null and reseller_name is null and company_confirmation is null)
        or (reseller_id is not null and reseller_code is not null and reseller_name is not null
            and company_confirmation is not null and length(trim(company_confirmation)) > 0 and payment_channel = 'MANUAL')
    );

create index saas_orders_reseller_company_created_idx
    on saas_orders(reseller_id, company_id, created_at desc, id desc) where reseller_id is not null;
