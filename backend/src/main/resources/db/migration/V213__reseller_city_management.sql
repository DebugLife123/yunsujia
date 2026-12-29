-- Resolve today's management relationship once for the board, correspondence and notifications.
create view saas_city_management_scope as
with province_contracts as (
    select t.*, count(*) over(partition by province_code) matches
    from saas_current_territories t where t.city is null and t.receives_province_share
)
select pt.reseller_id province_id, pt.id province_contract, p.name province,
       c.name city, c.code city_code, ct.id city_contract, ct.reseller_id city_id,
       ct.effective_from, ct.effective_until
from province_contracts pt
join saas_regions p on p.code=pt.province_code
join saas_regions c on c.parent_code=p.code
left join saas_service_cities sc on sc.city_code=c.code and sc.province_code=p.code
left join saas_current_territories ct on ct.city_code=c.code and ct.reseller_id=sc.reseller_id
where pt.matches=1;

create table saas_city_management (
    id uuid primary key default gen_random_uuid(),
    province_id uuid not null references reseller_partners(id),
    city_id uuid not null references reseller_partners(id),
    city_code varchar(6) not null references saas_regions(code),
    province_contract uuid not null,
    city_contract uuid not null,
    kind varchar(12) not null check(kind in ('NOTE','REMINDER','PROPOSAL')),
    body varchar(600) not null check(length(trim(body))>0),
    created_by uuid not null,
    created_at timestamptz not null default statement_timestamp(),
    decision varchar(12) check(decision in ('FEEDBACK','ACCEPT','DECLINE')),
    reply varchar(600) check(length(trim(reply))>0),
    replied_by uuid,
    replied_at timestamptz,
    check ((decision is null) = (reply is null) and (decision is null) = (replied_by is null)
           and (decision is null) = (replied_at is null)),
    check (decision is null or (kind='REMINDER' and decision='FEEDBACK')
           or (kind='PROPOSAL' and decision in ('ACCEPT','DECLINE'))),
    check (kind='NOTE' or province_id<>city_id)
);
create index saas_management_province_idx on saas_city_management(province_id,city_code,created_at desc);
create index saas_management_city_idx on saas_city_management(city_id,created_at desc) where kind='REMINDER';
create index saas_management_hq_idx on saas_city_management(created_at desc) where kind='PROPOSAL';

create view saas_current_city_management as
select m.* from saas_city_management m join saas_city_management_scope s
  on s.province_id=m.province_id and s.city_id=m.city_id and s.city_code=m.city_code
  and s.province_contract=m.province_contract and s.city_contract=m.city_contract;
