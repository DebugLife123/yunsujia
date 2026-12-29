update certification_fee_config
set amount_cents = 0,
    updated_by = null,
    updated_at = statement_timestamp()
where config_key = 'DEFAULT';
