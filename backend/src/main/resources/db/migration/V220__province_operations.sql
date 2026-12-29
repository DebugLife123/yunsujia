-- Origin gives the province a progress-only view of leads it supplied.
alter table saas_sales_leads add column origin_province_id uuid references reseller_partners(id);
create index saas_leads_origin on saas_sales_leads(origin_province_id,created_by) where origin_province_id is not null;

alter table company_reseller_links
    add column custody_territory_id uuid references reseller_territories(id),
    add column custody_until date,
    add column handover_requested_at timestamptz,
    add constraint custody_fields check (
        (custody_territory_id is null and custody_until is null and handover_requested_at is null)
        or (custody_territory_id is not null and custody_until is not null));

create view saas_service_provinces as
select province_code, (array_agg(reseller_id))[1] reseller_id, (array_agg(id))[1] territory_id
from saas_current_territories where city is null and receives_province_share
group by province_code having count(*)=1;

-- Keep the two kinds of service grants mutually exclusive, even for dual-role partners.
create or replace view saas_service_companies as
select c.id as company_id, a.reseller_id, l.assigned_at
from auth_companies c join saas_service_cities a
  on a.province_code=c.registered_province_code and a.city_code=c.registered_city_code
join company_reseller_links l on l.company_id=c.id and l.reseller_id=a.reseller_id
where l.custody_territory_id is null
union all
select c.id, a.reseller_id, l.assigned_at
from company_reseller_links l join auth_companies c on c.id=l.company_id
join saas_service_provinces a on a.territory_id=l.custody_territory_id
  and a.reseller_id=l.reseller_id and a.province_code=c.registered_province_code
join saas_regions r on r.code=c.registered_city_code and r.parent_code=a.province_code
where l.custody_until >= (now() at time zone 'Asia/Shanghai')::date;
