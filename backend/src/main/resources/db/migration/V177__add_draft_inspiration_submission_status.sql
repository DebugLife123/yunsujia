alter table inspiration_submissions
    drop constraint inspiration_submissions_status_check;

alter table inspiration_submissions
    add constraint inspiration_submissions_status_check
        check (status in ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED'));
