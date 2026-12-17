-- Update 49: "To be allocated" jobs (no date, time or technician yet) and fixed technician colours.
CREATE TABLE IF NOT EXISTS jobs_to_allocate (
  id TEXT PRIMARY KEY,
  customer_id TEXT,
  contact_id TEXT NOT NULL,                 -- HighLevel contact
  site_id TEXT,
  title TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 60,
  address TEXT,
  notes TEXT,
  needed_by TEXT,                           -- optional date it must be done by
  technician_id TEXT,                       -- optional preferred technician
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','booked','removed')),
  appointment_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_allocate_open ON jobs_to_allocate(status, needed_by);

-- {"<HighLevel user id>": "#2563eb", …}: each technician keeps their colour as staff come and go.
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('tech_colors', '{}');
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('office_suburb', 'Deagon');
