-- Update 119: where each customer came from, ad spend per lead source, and reports that don't need sending to the customer.

ALTER TABLE customers ADD COLUMN lead_source TEXT;          -- id from Settings › Lead sources (e.g. google_ads); NULL = not recorded
ALTER TABLE customers ADD COLUMN lead_source_detail TEXT;   -- e.g. who referred them, or what HighLevel said
ALTER TABLE customers ADD COLUMN lead_source_how TEXT;      -- picked | auto (filled in from HighLevel's attribution)
ALTER TABLE customers ADD COLUMN lead_source_at TEXT;
ALTER TABLE customers ADD COLUMN lead_source_by TEXT;
CREATE INDEX IF NOT EXISTS idx_customers_lead_source ON customers(lead_source);

-- Money spent on a lead source in a month (optional, typed in), for cost per lead / per job.
CREATE TABLE IF NOT EXISTS lead_spend (
  month       TEXT NOT NULL,      -- YYYY-MM
  source      TEXT NOT NULL,
  amount      REAL NOT NULL,
  updated_by  TEXT,
  updated_at  TEXT,
  PRIMARY KEY (month, source)
);

-- A submitted report that doesn't need sending to the customer (e.g. sent to the company the work was for). Undo deletes the row.
CREATE TABLE IF NOT EXISTS report_send_waivers (
  submission_id  TEXT PRIMARY KEY,
  reason         TEXT NOT NULL,   -- company | other_way | not_wanted | other
  company_id     TEXT,
  note           TEXT,
  created_by     TEXT,
  created_at     TEXT NOT NULL
);
