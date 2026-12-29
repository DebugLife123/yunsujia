create table saas_city_reseller_recommendations (
    id uuid primary key default gen_random_uuid(),
    recommender_id uuid not null references reseller_partners(id) on delete restrict,
    request_key uuid not null,
    province varchar(40) not null,
    city varchar(60) not null,
    candidate_name varchar(160) not null,
    contact_name varchar(120) not null,
    contact_info varchar(200) not null,
    note varchar(1000),
    status varchar(16) not null default 'PENDING',
    submitted_at timestamptz not null default statement_timestamp(),
    reviewed_by uuid,
    reviewed_at timestamptz,
    review_note varchar(500),
    activated_reseller_id uuid unique references reseller_partners(id) on delete restrict,
    activated_at timestamptz,
    unique (recommender_id, request_key),
    check (status in ('PENDING', 'APPROVED', 'REJECTED', 'ACTIVATED')),
    check ((status = 'PENDING' and reviewed_by is null and reviewed_at is null and review_note is null)
        or (status <> 'PENDING' and reviewed_by is not null and reviewed_at is not null)),
    check ((status = 'ACTIVATED' and activated_reseller_id is not null and activated_at is not null)
        or (status <> 'ACTIVATED' and activated_reseller_id is null and activated_at is null))
);

create index saas_city_recommendations_status_idx
    on saas_city_reseller_recommendations(status, submitted_at desc, id desc);
create index saas_city_recommendations_recommender_idx
    on saas_city_reseller_recommendations(recommender_id, submitted_at desc, id desc);
