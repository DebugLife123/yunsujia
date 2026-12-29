-- One exit covers the partner's entire account, including dual province/city roles.
create table saas_reseller_exits (
    id uuid primary key default gen_random_uuid(),
    reseller_id uuid not null references reseller_partners(id),
    origin varchar(12) not null check(origin in ('AGENT','HQ','EXPIRY')),
    state varchar(12) not null default 'PENDING' check(state in ('PENDING','REJECTED','APPROVED','SETTLING','CLOSED')),
    revision integer not null default 1,
    created_at timestamptz not null default statement_timestamp(),
    updated_at timestamptz not null default statement_timestamp()
);
create unique index saas_exit_once on saas_reseller_exits(reseller_id) where state<>'REJECTED';

-- Immutable checkpoints, including the balances as seen when each statement was issued.
create table saas_exit_events (
    exit_id uuid not null references saas_reseller_exits(id) on delete cascade,
    revision integer not null,
    actor_id uuid not null,
    action varchar(20) not null,
    reason varchar(300) not null check(length(trim(reason))>0),
    companies int not null,
    leads int not null,
    earned_cents bigint not null,
    paid_cents bigint not null,
    happened_at timestamptz not null default statement_timestamp(),
    primary key(exit_id,revision)
);

-- A late allocation may arrive after archive. Never reactivate the account for a supplement.
create view saas_exit_supplements as
select e.id,e.reseller_id,max(a.allocated_at) allocated_at
from saas_reseller_exits e
join saas_exit_events closed on closed.exit_id=e.id and closed.revision=e.revision
join lateral (
    select s.order_id,s.allocated_at,
           (case when s.province_reseller_id=e.reseller_id then s.province_share_cents else 0 end
            + case when s.city_reseller_id=e.reseller_id then s.city_share_cents else 0 end) as earned
    from saas_order_revenue_shares s
    where e.reseller_id in (s.province_reseller_id,s.city_reseller_id)
    union all
    select s.order_id,s.allocated_at,
           (case when s.province_reseller_id=e.reseller_id then s.province_share_cents else 0 end
            + case when s.city_reseller_id=e.reseller_id then s.city_share_cents else 0 end)
    from credit_recharge_revenue_shares s
    where e.reseller_id in (s.province_reseller_id,s.city_reseller_id)
) a on true
join saas_order_revenue_events r on r.order_id=a.order_id and r.kind='RECEIPT'
where e.state='CLOSED' and r.entry_on between date '2000-01-01' and (now() at time zone 'Asia/Shanghai')::date
group by e.id,e.reseller_id,closed.earned_cents
having sum(a.earned)>closed.earned_cents;
