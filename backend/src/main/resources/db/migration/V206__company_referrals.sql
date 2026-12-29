-- Public promotion codes are independent of internal partner codes and service contracts.
create sequence reseller_promotion_number start 100000;
alter table reseller_partners add column promotion_code varchar(24) not null
    default ('JY' || nextval('reseller_promotion_number')::text) unique;
alter sequence reseller_promotion_number owned by reseller_partners.promotion_code;

create table saas_company_referrals (
    company_id uuid primary key references auth_companies(id) on delete cascade,
    promoter_id uuid not null references reseller_partners(id) on delete restrict,
    promotion_code varchar(24) not null,
    registered_at timestamptz not null default statement_timestamp()
);
create index saas_company_referrals_promoter_idx on saas_company_referrals(promoter_id);
