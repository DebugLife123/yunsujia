alter table company_inquiry_events drop constraint company_inquiry_events_event_type_check;
alter table company_inquiry_events add constraint company_inquiry_events_event_type_check
    check (event_type in ('CREATED', 'STATUS_CHANGED', 'REPLY', 'MATERIAL', 'CASE', 'STYLE_TEMPLATE', 'PROJECT_QUOTE'));

alter table company_inquiry_events add column quote_revision integer;
alter table company_inquiry_events add column quote_payload jsonb;
alter table company_inquiry_events add constraint inquiry_project_quote_fields check (
    (event_type = 'PROJECT_QUOTE' and actor_type = 'COMPANY' and request_id is not null
        and quote_revision is not null and quote_revision > 0 and quote_payload is not null)
    or (event_type <> 'PROJECT_QUOTE' and quote_revision is null and quote_payload is null)
);

create unique index company_inquiry_quote_revision_idx
    on company_inquiry_events(inquiry_id, quote_revision) where quote_revision is not null;
