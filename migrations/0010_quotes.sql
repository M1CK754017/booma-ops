-- Quotes: built in Booma, accepted online by the customer, then turned into Xero invoices.
CREATE TABLE quotes (
  id                  TEXT PRIMARY KEY,
  quote_number        TEXT UNIQUE,
  customer_id         TEXT NOT NULL REFERENCES customers(id),
  submission_id       TEXT REFERENCES form_submissions(id),   -- the report that led to the quote, if any
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined','invoiced')),
  title               TEXT NOT NULL DEFAULT '',
  intro               TEXT NOT NULL DEFAULT '',
  options             TEXT NOT NULL DEFAULT '[]',              -- JSON: [{ name, description, lineItems: [{ description, quantity, unitPrice }] }]
  terms               TEXT NOT NULL DEFAULT '',
  valid_until         TEXT NOT NULL,
  deposit_type        TEXT NOT NULL DEFAULT 'none' CHECK (deposit_type IN ('none','percent','amount')),
  deposit_value       REAL NOT NULL DEFAULT 0,
  accepted_option     INTEGER,
  accepted_total      REAL,
  accepted_name       TEXT,
  accepted_via        TEXT,                                    -- 'online' or 'staff'
  accepted_at         TEXT,
  declined_at         TEXT,
  decline_reason      TEXT,
  sent_at             TEXT,
  booked_at           TEXT,
  deposit_invoice_id  TEXT REFERENCES invoices(id),
  final_invoice_id    TEXT REFERENCES invoices(id),
  created_by          TEXT REFERENCES users(id),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_quotes_customer ON quotes(customer_id);
CREATE INDEX idx_quotes_status ON quotes(status, valid_until);

ALTER TABLE invoices ADD COLUMN quote_id TEXT;
ALTER TABLE invoices ADD COLUMN kind TEXT NOT NULL DEFAULT 'standard';   -- standard, deposit or balance
