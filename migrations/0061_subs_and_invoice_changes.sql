-- Update 113: subcontractor logins, changing issued invoices, and the audit log of price and invoice changes.

-- A login can belong to a subcontractor (their company record in HR). They work as a technician.
ALTER TABLE users ADD COLUMN subcontractor_id TEXT REFERENCES subcontractors(id);
-- 1 = can't sign in while a licence or insurance on file has expired (switch off per person).
ALTER TABLE users ADD COLUMN sub_block_expired INTEGER NOT NULL DEFAULT 1;

-- Every change to an invoice after it was issued, and every price that differs from the price list. Never edited or deleted.
CREATE TABLE IF NOT EXISTS invoice_changes (
  id            TEXT PRIMARY KEY,
  invoice_id    TEXT REFERENCES invoices(id),
  kind          TEXT NOT NULL CHECK (kind IN ('changed','addon','price')),   -- changed = issued invoice changed; addon = new invoice for a paid one; price = price-list difference on a new invoice
  addon_invoice_id TEXT REFERENCES invoices(id),                              -- kind 'addon': the new invoice
  reason        TEXT NOT NULL,                                                -- added_field, customer_extra, discount, mistake, other
  note          TEXT,
  before_lines  TEXT,                                                         -- JSON
  after_lines   TEXT,                                                         -- JSON
  before_total  REAL,
  after_total   REAL,
  detail        TEXT,                                                         -- JSON: price-list differences [{description, listPrice, price}]
  user_id       TEXT REFERENCES users(id),
  user_name     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reviewed_by   TEXT REFERENCES users(id),
  reviewed_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoice_changes_invoice ON invoice_changes(invoice_id, created_at);
CREATE INDEX IF NOT EXISTS idx_invoice_changes_review ON invoice_changes(reviewed_at, created_at);
