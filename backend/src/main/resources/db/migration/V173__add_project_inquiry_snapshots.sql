alter table company_inquiries
    add column project_id uuid,
    add column project_snapshot jsonb,
    add constraint company_inquiries_project_snapshot_check
        check ((project_id is null) = (project_snapshot is null));

create index company_inquiries_consumer_project_idx
    on company_inquiries(consumer_id, project_id, created_at desc)
    where project_id is not null;
