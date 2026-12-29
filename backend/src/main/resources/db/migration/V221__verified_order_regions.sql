-- Keep the immutable checkout snapshot intact, including legacy locked nulls.
create table saas_verified_order_regions (
    order_id uuid primary key references saas_orders(id) on delete cascade,
    province varchar(40) not null,
    city varchar(60) not null,
    verified_by uuid not null,
    verified_at timestamptz not null default statement_timestamp(),
    check (saas_city_code(saas_province_code(province), city) is not null)
);

create view saas_unreceipted_manual_orders as
select o.id, o.order_no, c.name, o.created_at, coalesce(o.reviewed_at, o.updated_at) as activated_at
from saas_orders o join auth_companies c on c.id=o.company_id
where o.status='ACTIVATED' and o.payment_channel='MANUAL' and not c.is_demo
  and not exists (select 1 from saas_order_receipts r where r.order_id=o.id);
