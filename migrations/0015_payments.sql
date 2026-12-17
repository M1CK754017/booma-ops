-- Update 28: taking payment at the job (Stripe card payments and Square), recorded in Xero.
CREATE TABLE payments (
  id                TEXT PRIMARY KEY,
  invoice_id        TEXT NOT NULL REFERENCES invoices(id),
  method            TEXT NOT NULL CHECK (method IN ('stripe','square')),
  amount            REAL NOT NULL,
  paid_on           TEXT NOT NULL,                 -- Brisbane date
  reference         TEXT,                          -- Stripe payment id or Square receipt number
  stripe_session_id TEXT UNIQUE,                   -- stops a Stripe payment being recorded twice
  taken_by          TEXT REFERENCES users(id),     -- null when the customer paid from a link
  xero_status       TEXT NOT NULL DEFAULT 'pending' CHECK (xero_status IN ('pending','recorded','failed','not_set_up')),
  xero_payment_id   TEXT,
  xero_error        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_payments_invoice ON payments(invoice_id);
CREATE INDEX idx_payments_xero ON payments(xero_status);

-- Short "pay now" links: app.../p/K7QX2MPA
CREATE TABLE pay_links (
  code              TEXT PRIMARY KEY,
  invoice_id        TEXT NOT NULL REFERENCES invoices(id),
  created_by        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at        TEXT NOT NULL,
  stripe_session_id TEXT,                          -- the open Stripe checkout, reused so a customer can't pay twice
  stripe_session_url TEXT,
  stripe_session_amount INTEGER,                   -- cents
  stripe_session_expires TEXT
);
CREATE INDEX idx_pay_links_invoice ON pay_links(invoice_id);

-- Stripe notifications already handled.
CREATE TABLE stripe_events (
  id          TEXT PRIMARY KEY,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
