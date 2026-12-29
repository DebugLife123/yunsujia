ALTER TABLE auth_users
    ADD COLUMN password_change_required BOOLEAN NOT NULL DEFAULT FALSE;
