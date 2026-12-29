alter table saas_orders
    add column order_type varchar(16) not null default 'SUBSCRIPTION',
    add column source_plan_id uuid references saas_plans(id),
    add column source_expires_at timestamptz,
    add constraint saas_orders_order_type_check check (order_type in ('SUBSCRIPTION', 'UPGRADE'));

create index saas_orders_upgrade_source_idx on saas_orders(company_id, order_type, created_at desc)
    where order_type = 'UPGRADE';
