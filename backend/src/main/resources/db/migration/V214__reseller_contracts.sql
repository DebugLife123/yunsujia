create table saas_reseller_contracts (
    id uuid primary key default gen_random_uuid(),
    reseller_id uuid not null references reseller_partners(id),
    number varchar(80) not null unique,
    subject varchar(160) not null,
    legal_name varchar(60) not null,
    contact varchar(60) not null,
    phone varchar(60) not null,
    credit_code varchar(18) not null check (credit_code ~ '^[0-9A-Z]{18}$'),
    province_code varchar(6) not null references saas_regions(code),
    city_code varchar(6) references saas_regions(code),
    starts_on date not null,
    ends_on date not null check(ends_on>=starts_on),
    previous_id uuid references saas_reseller_contracts(id),
    territory_id uuid unique references reseller_territories(id),
    state varchar(12) not null default 'DRAFT' check(state in ('DRAFT','PENDING','SIGNED','VOID')),
    signed_on date,
    terminated_on date,
    reason varchar(400),
    payout_holder varchar(120),
    payout_bank varchar(120),
    payout_tail char(4),
    payout_reference varchar(120),
    revision integer not null default 1,
    created_by uuid not null,
    updated_at timestamptz not null default statement_timestamp(),
    check ((state='SIGNED')=(territory_id is not null) and (state='SIGNED')=(signed_on is not null)),
    check (terminated_on is null or (state='SIGNED' and terminated_on>=starts_on and terminated_on<ends_on))
);
create unique index saas_contract_renewal on saas_reseller_contracts(previous_id)
    where previous_id is not null and state<>'VOID';
create index saas_contract_owner on saas_reseller_contracts(reseller_id,ends_on);

create table saas_contract_files (
    id uuid primary key default gen_random_uuid(),
    contract_id uuid not null references saas_reseller_contracts(id) on delete cascade,
    kind varchar(16) not null check(kind in ('STAMPED','LICENSE','AUTHORIZATION','SUPPLEMENT')),
    version integer not null check(version>0),
    name varchar(255) not null,
    media_type varchar(40) not null,
    uploaded_by uuid not null,
    uploaded_at timestamptz not null default statement_timestamp(),
    unique(contract_id,kind,version)
);

create view saas_contract_status as
select d.*, p.name province,c.name city,a.name reseller_name,a.code reseller_code,
       prev.number previous_number, nxt.number renewal_number, nxt.state='SIGNED' as renewed,
       case when d.state<>'SIGNED' then d.state
            when d.terminated_on is not null and d.terminated_on<clock.today then 'TERMINATED'
            when d.ends_on<clock.today then 'EXPIRED'
            when d.starts_on>clock.today then 'SCHEDULED'
            when d.terminated_on is not null then 'ENDING'
            when d.ends_on-clock.today<=30 then 'EXPIRING'
            else 'ACTIVE' end status,
       case when d.state<>'SIGNED' or nxt.state='SIGNED' then null
            when d.terminated_on is not null then case when d.terminated_on<clock.today then 'TERMINATED' else 'ENDING' end
            when d.ends_on<clock.today then 'EXPIRED'
            when d.ends_on-clock.today<=7 then '7'
            when d.ends_on-clock.today<=30 then '30'
            when d.ends_on-clock.today<=90 then '90' end reminder
from saas_reseller_contracts d
cross join (select (now() at time zone 'Asia/Shanghai')::date today) clock
join reseller_partners a on a.id=d.reseller_id
join saas_regions p on p.code=d.province_code
left join saas_regions c on c.code=d.city_code
left join saas_reseller_contracts prev on prev.id=d.previous_id
left join saas_reseller_contracts nxt on nxt.previous_id=d.id and nxt.state<>'VOID';

-- Unconfirmed renewals and the headquarters-only reminder are not part of the reseller archive.
create view saas_owner_contract_status as
select d.id,d.reseller_id,d.reseller_code,d.reseller_name,d.number,d.subject,d.legal_name,d.contact,d.phone,
       d.credit_code,d.province_code,d.city_code,d.province,d.city,d.starts_on,d.ends_on,d.signed_on,d.terminated_on,
       d.reason,d.previous_id,d.previous_number,case when d.renewed then d.renewal_number end renewal_number,
       d.status,nullif(d.reminder,'90') reminder,d.payout_holder,d.payout_bank,d.payout_tail,d.payout_reference,
       d.revision,d.territory_id,d.updated_at,d.state
from saas_contract_status d where d.state='SIGNED';
