-- Update 32: job sheets (printable, emailed to technicians the evening before).
ALTER TABLE users ADD COLUMN ghl_user_id TEXT;       -- the HighLevel team member whose jobs are theirs (matched by email, or chosen)
ALTER TABLE users ADD COLUMN ghl_contact_id TEXT;    -- HighLevel contact (tagged booma-staff) used to email them

-- Which evening job sheets have gone out, so each is sent once.
CREATE TABLE jobsheet_sends (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sheet_date TEXT NOT NULL,
  sent_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  jobs       INTEGER,
  error      TEXT,
  PRIMARY KEY (user_id, sheet_date)
);
