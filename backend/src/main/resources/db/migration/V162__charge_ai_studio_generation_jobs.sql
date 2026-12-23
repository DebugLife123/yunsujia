alter table ai_studio_generation_jobs
    add column credit_operation_id uuid references personal_credit_operations(id) on delete set null;
