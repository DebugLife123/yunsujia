-- Keep the source identifier after a template is deleted so conversations retain their origin.
alter table company_inquiries add column style_submission_id uuid;
create index company_inquiries_style_submission_idx on company_inquiries(style_submission_id)
    where style_submission_id is not null;
