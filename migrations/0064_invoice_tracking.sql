-- Update 118: invoice tracking.
-- Every invoice SMS/email (first send, reminder, pay link) is logged with HighLevel's message id and delivery status,
-- and every time the customer opens Booma's invoice page (/p/<code>) it is recorded.

CREATE TABLE invoice_sends (
  id              TEXT PRIMARY KEY,
  invoice_id      TEXT NOT NULL REFERENCES invoices(id),
  kind            TEXT NOT NULL,                 -- invoice | reminder | pay_link
  method          TEXT NOT NULL,                 -- sms | email
  link_kind       TEXT,                          -- booma (the /p/ page) | xero (Xero's online invoice)
  sent_at         TEXT NOT NULL,
  sent_by         TEXT,
  ghl_message_id  TEXT,
  status          TEXT NOT NULL DEFAULT 'sent',  -- sent | delivered | read | opened | clicked | failed | not_sent
  status_at       TEXT,
  status_checks   INTEGER NOT NULL DEFAULT 0,
  error           TEXT
);
CREATE INDEX idx_invoice_sends_invoice ON invoice_sends(invoice_id, sent_at);
CREATE INDEX idx_invoice_sends_status ON invoice_sends(status, sent_at);

CREATE TABLE invoice_views (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id  TEXT NOT NULL REFERENCES invoices(id),
  code        TEXT,
  kind        TEXT NOT NULL,                     -- page | checkout | pdf
  at          TEXT NOT NULL,
  device      TEXT
);
CREATE INDEX idx_invoice_views_invoice ON invoice_views(invoice_id, at);

-- Summary on the invoice itself, so lists and Home can filter without extra queries.
ALTER TABLE invoices ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN first_viewed_at TEXT;
ALTER TABLE invoices ADD COLUMN last_viewed_at TEXT;
ALTER TABLE invoices ADD COLUMN last_send_status TEXT;
ALTER TABLE invoices ADD COLUMN last_send_method TEXT;
ALTER TABLE invoices ADD COLUMN xero_marked_sent_at TEXT;
