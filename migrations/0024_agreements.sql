-- Pre-inspection agreements (update 42): sent before a termite inspection, signed online (or on the technician's phone).
CREATE TABLE IF NOT EXISTS agreements (
  id TEXT PRIMARY KEY,
  number TEXT,                                -- e.g. BPC-A0001, quoted on the report
  code TEXT NOT NULL UNIQUE,                  -- 8-character link code: /a/K7QX2MPA
  customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT,
  appointment_id TEXT,                        -- the inspection job
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('draft','sent','signed','void')),
  details TEXT NOT NULL,                      -- JSON: client, provider, property, inspection type/date, price, special conditions
  terms TEXT NOT NULL,                        -- the wording the customer saw (frozen when sent)
  signed_name TEXT,
  signature_key TEXT,                         -- R2 PNG of the drawn signature
  signed_at TEXT,
  signed_ip TEXT,
  signed_agent TEXT,
  signed_via TEXT,                            -- 'online' or 'on site'
  copy_requested INTEGER NOT NULL DEFAULT 0,
  invoice_id TEXT,                            -- when the customer chose to pay now
  sent_at TEXT,
  sent_by TEXT,
  reminder_sent_at TEXT,
  opened_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_agreements_customer ON agreements(customer_id);
CREATE INDEX IF NOT EXISTS idx_agreements_job ON agreements(appointment_id);

INSERT OR IGNORE INTO app_settings (key, value) VALUES ('agreement_next_number', '1');
