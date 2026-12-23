alter table company_inquiry_events drop constraint company_inquiry_events_event_type_check;
alter table company_inquiry_events add constraint company_inquiry_events_event_type_check
    check (event_type in ('CREATED', 'STATUS_CHANGED', 'REPLY', 'MATERIAL', 'CASE', 'STYLE_TEMPLATE', 'PROJECT_QUOTE', 'SITE_VISIT'));

alter table company_inquiry_events add column site_visit_payload jsonb;
alter table company_inquiry_events add constraint inquiry_site_visit_fields check (
    (event_type = 'SITE_VISIT' and actor_type in ('CONSUMER', 'COMPANY')
        and request_id is not null and site_visit_payload is not null)
    or (event_type <> 'SITE_VISIT' and site_visit_payload is null)
);
create index company_inquiry_site_visit_latest_idx
    on company_inquiry_events(inquiry_id, id desc) where event_type = 'SITE_VISIT';
