alter table saas_reseller_settlement_payments
    add column receipt_object_key varchar(320),
    add column receipt_file_name varchar(255),
    add column receipt_media_type varchar(120),
    add column receipt_uploaded_at timestamptz;
