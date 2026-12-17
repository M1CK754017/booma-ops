-- Update 46: pre-service advice (general pest and rodent), sent before a job as a link and an emailed PDF.
-- The customer can optionally answer a few questions and acknowledge it (name + signature).
CREATE TABLE IF NOT EXISTS service_advice (
  id TEXT PRIMARY KEY,
  number TEXT,                                -- BPC-PS0001
  code TEXT NOT NULL UNIQUE,                  -- 8-character link code: /s/K7QX2MPA
  kind TEXT NOT NULL DEFAULT 'general-pest',  -- general-pest | rodent
  customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT,
  appointment_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('draft','sent','acknowledged','void')),
  details TEXT NOT NULL,                      -- JSON: client, provider, property, service date, job title/number, site contact
  wording TEXT NOT NULL,                      -- the advice the customer was sent (frozen)
  answers TEXT,                               -- JSON: preparations, sensitive[], sensitiveOther, details, roof, comments
  ack_name TEXT,
  ack_email TEXT,
  signature_key TEXT,
  ack_at TEXT,
  ack_ip TEXT,
  ack_agent TEXT,
  ack_via TEXT,                               -- online | on site
  sent_at TEXT,
  sent_by TEXT,
  opened_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_advice_customer ON service_advice(customer_id);
CREATE INDEX IF NOT EXISTS idx_advice_job ON service_advice(appointment_id);

INSERT OR IGNORE INTO app_settings (key, value) VALUES ('advice_next_number', '1');

-- PDFs of agreements and advice are kept once made (key includes the state, so a signed copy is a new file).
ALTER TABLE agreements ADD COLUMN pdf_key TEXT;
