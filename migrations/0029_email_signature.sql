-- Update 50: email signatures. Each person's own details + one business footer (app_settings 'email_signature').
ALTER TABLE users ADD COLUMN sig_title TEXT;            -- e.g. "Owner · Senior Technician"
ALTER TABLE users ADD COLUMN sig_mobile TEXT;           -- shown in the signature (defaults to the user's phone)
ALTER TABLE users ADD COLUMN sig_show_licence INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN sig_on INTEGER NOT NULL DEFAULT 1;   -- 0 = business footer only
