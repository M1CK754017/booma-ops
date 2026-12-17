-- Invoicing through Xero. Booma stores a link to each sales invoice it creates, plus the
-- amount and status. Nothing else from Xero is stored.

CREATE TABLE app_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
INSERT INTO app_settings (key, value) VALUES
  ('invoice_terms_days', '3'),          -- default days until an invoice is due
  ('xero_sales_account', '200'),        -- Xero account code for sales (200 is Xero's default "Sales")
  ('xero_tax_type', 'OUTPUT');          -- OUTPUT = GST on Income; NONE if not registered for GST

-- One row: the Xero connection. Tokens are replaced every time they refresh.
CREATE TABLE xero_connection (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  tenant_id      TEXT NOT NULL,
  tenant_name    TEXT,
  access_token   TEXT NOT NULL,
  refresh_token  TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  scopes         TEXT,
  connected_by   TEXT REFERENCES users(id),
  connected_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Price list used when building an invoice (and, later, quotes). Prices include GST.
CREATE TABLE services (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT,
  unit_price   REAL,
  active       INTEGER NOT NULL DEFAULT 1,
  sort_order   INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE invoices (
  id                TEXT PRIMARY KEY,
  submission_id     TEXT REFERENCES form_submissions(id),
  customer_id       TEXT REFERENCES customers(id),
  xero_invoice_id   TEXT UNIQUE,
  invoice_number    TEXT,
  status            TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','awaiting_payment','paid','voided')),
  contact_name      TEXT,
  reference         TEXT,
  issued_on         TEXT NOT NULL,
  due_date          TEXT NOT NULL,
  total             REAL NOT NULL DEFAULT 0,
  amount_due        REAL NOT NULL DEFAULT 0,
  line_items        TEXT NOT NULL DEFAULT '[]',
  online_url        TEXT,
  paid_on_site_method  TEXT,
  paid_on_site_at      TEXT,
  sent_at           TEXT,
  created_by        TEXT REFERENCES users(id),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  synced_at         TEXT
);
-- A report can only have one live invoice (stops double-taps creating two).
CREATE UNIQUE INDEX idx_invoices_submission ON invoices(submission_id) WHERE status != 'voided' AND submission_id IS NOT NULL;
CREATE INDEX idx_invoices_status ON invoices(status, due_date);
CREATE INDEX idx_invoices_customer ON invoices(customer_id);
