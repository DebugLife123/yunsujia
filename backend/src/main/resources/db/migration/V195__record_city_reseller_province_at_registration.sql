alter table reseller_territories
    add column province_reseller_at_registration uuid references reseller_partners(id) on delete set null,
    add column province_affiliation_recorded_at timestamptz,
    add constraint reseller_territories_province_affiliation_check
        check ((province_affiliation_recorded_at is null or city is not null)
            and (province_reseller_at_registration is null or province_affiliation_recorded_at is not null));
