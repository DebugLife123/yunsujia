create table saas_sales_leads (
    id uuid primary key default gen_random_uuid(),
    city_code varchar(6) not null references saas_regions(code),
    reseller_id uuid references reseller_partners(id),
    created_by uuid not null,
    created_at timestamptz not null default now(),
    name varchar(120) not null,
    contact varchar(60) not null,
    phone varchar(30) not null,
    wechat varchar(80),
    company_size varchar(40),
    source varchar(24) not null check(source in ('DIRECT','REFERRAL','HQ','RECOMMENDATION','OTHER')),
    plan varchar(60),
    expected_on date,
    note varchar(600),
    stage varchar(24) not null default 'NEW' check(stage in ('NEW','CONTACTED','INTERESTED','DEMO','QUOTE','WAITING','LOST','CLOSED')),
    next_on date,
    company_id uuid unique references auth_companies(id),
    converted_at timestamptz,
    revision integer not null default 1,
    check ((company_id is null) = (converted_at is null))
);
create index saas_leads_owner on saas_sales_leads(reseller_id,city_code,next_on);
create unique index saas_leads_active_phone on saas_sales_leads(city_code,phone)
    where stage not in ('CLOSED','LOST');
create unique index saas_leads_active_company on saas_sales_leads(city_code,lower(regexp_replace(name,'[[:space:]]','','g')))
    where stage not in ('CLOSED','LOST');

create table saas_lead_events (
    lead_id uuid not null references saas_sales_leads(id) on delete cascade,
    revision integer not null,
    actor_id uuid not null,
    reseller_id uuid references reseller_partners(id),
    action varchar(20) not null,
    stage varchar(24) not null,
    note varchar(600) not null,
    next_on date,
    happened_at timestamptz not null default statement_timestamp(),
    primary key(lead_id,revision)
);

-- Read actual milestones without changing service assignments, promotion records or revenue.
create view saas_lead_progress as
select l.*, c.name city, p.name province, p.code province_code, r.name owner_name,
    case when l.company_id is null then l.stage
         when exists(select 1 from saas_orders o join saas_order_receipts a on a.order_id=o.id
                     where o.company_id=l.company_id and o.payment_channel <> 'SANDBOX')
           or exists(select 1 from credit_recharge_orders o where o.company_id=l.company_id
                     and o.status='PAID' and o.payment_channel is distinct from 'SANDBOX') then 'PAID'
         when exists(select 1 from company_certifications f where f.company_id=l.company_id and f.status='APPROVED') then 'CERTIFIED'
         else 'REGISTERED' end progress
from saas_sales_leads l join saas_regions c on c.code=l.city_code
join saas_regions p on p.code=c.parent_code
left join reseller_partners r on r.id=l.reseller_id;
