-- Invoices without a report: drafts can now belong to a customer instead of a report.
CREATE TABLE invoice_drafts_v2 (
  id             TEXT PRIMARY KEY,
  submission_id  TEXT UNIQUE REFERENCES form_submissions(id),
  customer_id    TEXT REFERENCES customers(id),
  reference      TEXT,
  line_items     TEXT NOT NULL DEFAULT '[]',
  terms_days     INTEGER,
  due_date       TEXT,
  total          REAL NOT NULL DEFAULT 0,
  updated_by     TEXT REFERENCES users(id),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO invoice_drafts_v2 (id, submission_id, line_items, terms_days, due_date, total, updated_by, updated_at)
  SELECT 'dr_' || submission_id, submission_id, line_items, terms_days, due_date, total, updated_by, updated_at FROM invoice_drafts;
DROP TABLE invoice_drafts;
ALTER TABLE invoice_drafts_v2 RENAME TO invoice_drafts;
