-- Update 25: complete jobs, recurring jobs, follow-ups, withdrawn quotes, invoice issue date.

-- A recurring set of jobs booked together (e.g. quarterly x 20).
CREATE TABLE job_series (
  id             TEXT PRIMARY KEY,
  contact_id     TEXT NOT NULL,              -- HighLevel contact
  customer_id    TEXT REFERENCES customers(id),
  calendar_id    TEXT NOT NULL,
  technician_id  TEXT,
  title          TEXT NOT NULL,
  address        TEXT,
  notes          TEXT,
  frequency      TEXT NOT NULL,              -- weekly, fortnightly, monthly, 2-monthly, quarterly, 6-monthly, yearly
  job_count      INTEGER NOT NULL,
  start_date     TEXT NOT NULL,
  start_time     TEXT NOT NULL,
  duration_min   INTEGER NOT NULL DEFAULT 60,
  cancelled_at   TEXT,
  created_by     TEXT REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- What Booma knows about a HighLevel appointment: its series, whether it's a follow-up, and completion.
CREATE TABLE job_records (
  appointment_id  TEXT PRIMARY KEY,           -- HighLevel appointment id
  contact_id      TEXT,
  series_id       TEXT REFERENCES job_series(id),
  series_index    INTEGER,                    -- 0 = first job in the series
  kind            TEXT NOT NULL DEFAULT 'job' CHECK (kind IN ('job','followup')),
  followup_of     TEXT,                       -- appointment this follow-up came from
  followup_due    TEXT,                       -- latest date for the follow-up
  job_date        TEXT,
  completed_at    TEXT,
  completed_by    TEXT REFERENCES users(id),
  completed_on    TEXT,                       -- the service date recorded
  service_type    TEXT,
  next_due        TEXT,
  submission_id   TEXT REFERENCES form_submissions(id),
  review_tagged   INTEGER NOT NULL DEFAULT 0,
  results         TEXT,                       -- JSON: what happened in HighLevel at completion
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_job_records_series ON job_records(series_id, series_index);
CREATE INDEX idx_job_records_contact ON job_records(contact_id);

-- Products that need a follow-up visit (e.g. SAGR rodenticides: 35 days).
ALTER TABLE products ADD COLUMN followup_days INTEGER;

-- Invoices: choose the issue date (defaults to today).
ALTER TABLE invoice_drafts ADD COLUMN issued_on TEXT;

-- Quotes can be withdrawn after sending. SQLite can't change a CHECK rule, so the table is rebuilt.
CREATE TABLE quotes_v2 (
  id                  TEXT PRIMARY KEY,
  quote_number        TEXT UNIQUE,
  customer_id         TEXT NOT NULL REFERENCES customers(id),
  submission_id       TEXT REFERENCES form_submissions(id),
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined','invoiced','withdrawn')),
  title               TEXT NOT NULL DEFAULT '',
  intro               TEXT NOT NULL DEFAULT '',
  options             TEXT NOT NULL DEFAULT '[]',
  terms               TEXT NOT NULL DEFAULT '',
  valid_until         TEXT NOT NULL,
  deposit_type        TEXT NOT NULL DEFAULT 'none' CHECK (deposit_type IN ('none','percent','amount')),
  deposit_value       REAL NOT NULL DEFAULT 0,
  accepted_option     INTEGER,
  accepted_total      REAL,
  accepted_name       TEXT,
  accepted_via        TEXT,
  accepted_at         TEXT,
  declined_at         TEXT,
  decline_reason      TEXT,
  withdrawn_at        TEXT,
  sent_at             TEXT,
  booked_at           TEXT,
  deposit_invoice_id  TEXT REFERENCES invoices(id),
  final_invoice_id    TEXT REFERENCES invoices(id),
  created_by          TEXT REFERENCES users(id),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO quotes_v2 (id, quote_number, customer_id, submission_id, status, title, intro, options, terms, valid_until, deposit_type, deposit_value,
  accepted_option, accepted_total, accepted_name, accepted_via, accepted_at, declined_at, decline_reason, sent_at, booked_at,
  deposit_invoice_id, final_invoice_id, created_by, created_at, updated_at)
SELECT id, quote_number, customer_id, submission_id, status, title, intro, options, terms, valid_until, deposit_type, deposit_value,
  accepted_option, accepted_total, accepted_name, accepted_via, accepted_at, declined_at, decline_reason, sent_at, booked_at,
  deposit_invoice_id, final_invoice_id, created_by, created_at, updated_at FROM quotes;
DROP TABLE quotes;
ALTER TABLE quotes_v2 RENAME TO quotes;
CREATE INDEX idx_quotes_customer ON quotes(customer_id);
CREATE INDEX idx_quotes_status ON quotes(status, valid_until);
