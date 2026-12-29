alter table auth_users
    add column registered_province varchar(40),
    add column registered_city varchar(60),
    add constraint auth_users_registered_region_check
        check ((registered_province is null and registered_city is null)
            or (registered_province is not null and registered_city is not null
                and length(trim(registered_province)) > 0 and length(trim(registered_city)) > 0));

alter table saas_orders
    add column registered_province_snapshot varchar(40),
    add column registered_city_snapshot varchar(60),
    add column revenue_attribution_locked boolean not null default false,
    add column province_reseller_snapshot uuid references reseller_partners(id) on delete restrict,
    add column city_reseller_snapshot uuid references reseller_partners(id) on delete restrict,
    add constraint saas_orders_registered_region_snapshot_check
        check ((registered_province_snapshot is null and registered_city_snapshot is null)
            or (registered_province_snapshot is not null and registered_city_snapshot is not null));

update saas_orders o
set registered_province_snapshot = c.registered_province,
    registered_city_snapshot = c.registered_city
from auth_companies c
where c.id = o.company_id
  and c.registered_province is not null;

update saas_orders o
set registered_province_snapshot = s.province, registered_city_snapshot = s.city,
    province_reseller_snapshot = s.province_reseller_id, city_reseller_snapshot = s.city_reseller_id,
    revenue_attribution_locked = true
from saas_order_revenue_shares s
where s.order_id = o.id;

create table reseller_territories (
    id uuid primary key default gen_random_uuid(),
    reseller_id uuid not null references reseller_partners(id) on delete restrict,
    province varchar(40) not null check (length(trim(province)) > 0),
    city varchar(60),
    receives_province_share boolean not null,
    effective_from date not null,
    effective_until date,
    check ((city is null and receives_province_share)
        or (city is not null and length(trim(city)) > 0 and not receives_province_share)),
    check (effective_until is null or effective_until >= effective_from)
);

create unique index reseller_territories_province_start_idx
    on reseller_territories(province, effective_from desc) where city is null;
create unique index reseller_territories_city_start_idx
    on reseller_territories(province, city, effective_from desc) where city is not null;
create index reseller_territories_reseller_idx
    on reseller_territories(reseller_id, effective_from desc, province, city);

insert into reseller_territories(reseller_id, province, city, receives_province_share, effective_from)
select id, revenue_province, null, true, (statement_timestamp() at time zone 'Asia/Shanghai')::date
from reseller_partners
where revenue_province is not null and receives_province_share;

insert into reseller_territories(reseller_id, province, city, receives_province_share, effective_from)
select id, revenue_province, revenue_city, false, (statement_timestamp() at time zone 'Asia/Shanghai')::date
from reseller_partners
where revenue_province is not null and revenue_city is not null;

create function prevent_registered_region_change() returns trigger language plpgsql as $$
begin
    if old.registered_province is not null
       and (new.registered_province is distinct from old.registered_province
            or new.registered_city is distinct from old.registered_city) then
        raise exception 'registered region is immutable once set';
    end if;
    return new;
end;
$$;

create trigger auth_users_registered_region_immutable
before update of registered_province, registered_city on auth_users
for each row execute function prevent_registered_region_change();

create trigger auth_companies_registered_region_immutable
before update of registered_province, registered_city on auth_companies
for each row execute function prevent_registered_region_change();

create function prevent_order_region_snapshot_change() returns trigger language plpgsql as $$
begin
    if (old.revenue_attribution_locked or old.registered_province_snapshot is not null)
       and (new.registered_province_snapshot is distinct from old.registered_province_snapshot
            or new.registered_city_snapshot is distinct from old.registered_city_snapshot) then
        raise exception 'order registered region snapshot is immutable once set';
    end if;
    if old.revenue_attribution_locked
       and (not new.revenue_attribution_locked
            or new.province_reseller_snapshot is distinct from old.province_reseller_snapshot
            or new.city_reseller_snapshot is distinct from old.city_reseller_snapshot) then
        raise exception 'order reseller attribution is immutable once set';
    end if;
    return new;
end;
$$;

create trigger saas_orders_registered_region_snapshot_immutable
before update of registered_province_snapshot, registered_city_snapshot, revenue_attribution_locked,
    province_reseller_snapshot, city_reseller_snapshot on saas_orders
for each row execute function prevent_order_region_snapshot_change();
