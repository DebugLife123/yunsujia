alter table platform_contact_settings
    add column if not exists company_extra_credit_cost numeric(10,2)
        check (company_extra_credit_cost is null
            or (company_extra_credit_cost >= 0 and company_extra_credit_cost <= 100000));
