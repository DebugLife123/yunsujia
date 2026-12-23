alter table ai_studio_admin_settings
    add column allowed_models_json jsonb not null default '[]'::jsonb;

update ai_studio_admin_settings
set allowed_models_json = jsonb_build_array(model)
where model <> '';
