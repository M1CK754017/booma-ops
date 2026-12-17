-- Update 124: the demo copy. Only used when DEMO_MODE = "1" (the tables stay empty in the real app).
-- The pretend HighLevel, Xero and Stripe keep what they "know" here, one JSON value per part.
CREATE TABLE IF NOT EXISTS demo_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Every text and email the demo would have sent. Nothing in here ever leaves the demo.
CREATE TABLE IF NOT EXISTS demo_outbox (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  channel     TEXT NOT NULL,             -- sms | email
  via         TEXT NOT NULL,             -- HighLevel | Xero | Mailbox
  to_name     TEXT,
  to_address  TEXT,
  subject     TEXT,
  body        TEXT,
  contact_id  TEXT
);
CREATE INDEX IF NOT EXISTS idx_demo_outbox_created ON demo_outbox(created_at);
