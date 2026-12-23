alter table company_inquiries
    add column consumer_read_through bigint not null default 0,
    add column company_read_through bigint not null default 0;

create index company_inquiry_events_incoming_idx
    on company_inquiry_events(inquiry_id, actor_type, id);
