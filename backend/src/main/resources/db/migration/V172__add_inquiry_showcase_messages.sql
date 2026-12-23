alter table company_inquiry_events drop constraint company_inquiry_events_event_type_check;
alter table company_inquiry_events add constraint company_inquiry_events_event_type_check
    check (event_type in ('CREATED', 'STATUS_CHANGED', 'REPLY', 'MATERIAL', 'CASE', 'STYLE_TEMPLATE'));
-- Keep the source identity and sent title after a case or template is deleted.
alter table company_inquiry_events add column showcase_id uuid;
alter table company_inquiry_events add column showcase_name varchar(200);
alter table company_inquiry_events add constraint inquiry_showcase_message_fields check (
    event_type not in ('CASE', 'STYLE_TEMPLATE') or (actor_type = 'COMPANY'
        and showcase_id is not null and showcase_name is not null and request_id is not null)
);
