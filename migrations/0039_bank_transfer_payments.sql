-- Update 73: payments can be a bank transfer as well as Stripe or Square.
-- SQLite can't change a CHECK rule in place, so the payments table is copied into a new one with the wider rule.
-- Every column and row is kept; nothing else refers to this table.
CREATE TABLE payments_new (
  id                TEXT PRIMARY KEY,
  invoice_id        TEXT NOT NULL REFERENCES invoices(id),
  method            TEXT NOT NULL CHECK (method IN ('stripe','square','bank')),
  amount            REAL NOT NULL,
  paid_on           TEXT NOT NULL,                 -- Brisbane date (for a bank transfer: the day the money arrived)
  reference         TEXT,                          -- Stripe payment id, Square receipt number or the transfer's reference
  stripe_session_id TEXT UNIQUE,
  taken_by          TEXT REFERENCES users(id),
  xero_status       TEXT NOT NULL DEFAULT 'pending' CHECK (xero_status IN ('pending','recorded','failed','not_set_up')),
  xero_payment_id   TEXT,
  xero_error        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  square_payment_id TEXT,
  receipt_sent_at   TEXT,
  receipt_error     TEXT,
  found_in_xero     INTEGER NOT NULL DEFAULT 0
);
INSERT INTO payments_new (id, invoice_id, method, amount, paid_on, reference, stripe_session_id, taken_by, xero_status, xero_payment_id, xero_error, created_at, square_payment_id, receipt_sent_at, receipt_error, found_in_xero)
  SELECT id, invoice_id, method, amount, paid_on, reference, stripe_session_id, taken_by, xero_status, xero_payment_id, xero_error, created_at, square_payment_id, receipt_sent_at, receipt_error, found_in_xero FROM payments;
DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;
CREATE INDEX idx_payments_invoice ON payments(invoice_id);
CREATE INDEX idx_payments_xero ON payments(xero_status);
CREATE UNIQUE INDEX idx_payments_square ON payments(square_payment_id) WHERE square_payment_id IS NOT NULL;
