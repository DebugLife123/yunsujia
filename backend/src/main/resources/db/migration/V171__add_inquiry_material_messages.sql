alter table company_inquiry_events drop constraint company_inquiry_events_event_type_check;
alter table company_inquiry_events add constraint company_inquiry_events_event_type_check
    check (event_type in ('CREATED', 'STATUS_CHANGED', 'REPLY', 'MATERIAL'));
-- Retain the material identity and original name even when the quote is later removed.
alter table company_inquiry_events add column material_quote_id uuid;
alter table company_inquiry_events add column material_name varchar(160);
alter table company_inquiry_events add column request_id uuid unique;
alter table company_inquiry_events add constraint inquiry_material_message_fields check (
    event_type <> 'MATERIAL' or (actor_type = 'COMPANY' and material_quote_id is not null
        and material_name is not null and request_id is not null)
);
