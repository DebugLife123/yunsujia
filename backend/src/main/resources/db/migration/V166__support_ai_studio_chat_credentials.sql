-- main uses separate credentials for text and image providers. Preserve that boundary.
alter table ai_studio_admin_settings add column encrypted_chat_api_key text;
