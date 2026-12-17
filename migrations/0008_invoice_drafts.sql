-- Draft invoices: saved in Booma only, nothing is sent to Xero until the invoice is created.
CREATE TABLE invoice_drafts (
  submission_id  TEXT PRIMARY KEY REFERENCES form_submissions(id),
  line_items     TEXT NOT NULL DEFAULT '[]',
  terms_days     INTEGER,
  due_date       TEXT,
  total          REAL NOT NULL DEFAULT 0,
  updated_by     TEXT REFERENCES users(id),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
