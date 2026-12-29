-- A company can be serviced only through an explicit assignment in a currently valid city.
create view saas_current_territories as
select t.* from reseller_territories t join reseller_partners p on p.id=t.reseller_id
where p.status='ACTIVE' and t.province_code is not null
  and t.effective_from <= (now() at time zone 'Asia/Shanghai')::date
  and (t.effective_until is null or t.effective_until >= (now() at time zone 'Asia/Shanghai')::date);

create view saas_service_cities as
select province_code, city_code, (array_agg(reseller_id))[1] as reseller_id
from saas_current_territories where city_code is not null and city is not null
group by province_code, city_code having count(*)=1;

create view saas_service_companies as
select c.id as company_id, a.reseller_id, l.assigned_at
from auth_companies c join saas_service_cities a
  on a.province_code=c.registered_province_code and a.city_code=c.registered_city_code
join company_reseller_links l on l.company_id=c.id and l.reseller_id=a.reseller_id;

alter table auth_companies add column service_revision integer not null default 0;
create table saas_company_handovers (
    company_id uuid not null references auth_companies(id) on delete cascade,
    revision integer not null,
    previous_reseller uuid references reseller_partners(id),
    next_reseller uuid references reseller_partners(id),
    actor_id uuid not null,
    reason varchar(300) not null check (length(trim(reason))>0),
    changed_at timestamptz not null default statement_timestamp(),
    primary key(company_id,revision),
    check(previous_reseller is distinct from next_reseller)
);
