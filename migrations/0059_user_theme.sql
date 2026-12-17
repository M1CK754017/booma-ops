-- Update 107: each person's choice of light or dark colours ('light', 'dark' or 'auto' = match the device).
ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'light';
