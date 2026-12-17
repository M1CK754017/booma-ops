-- Update 54: Active Termite Treatment & Service Report. A management program groups the visit reports (one report per visit).
CREATE TABLE IF NOT EXISTS termite_programs (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  number TEXT NOT NULL UNIQUE,                 -- BPC-TMP0001
  customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT,
  plan_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','complete','stopped')),
  planned_visits INTEGER,
  frequency TEXT,
  started_on TEXT,
  last_visit_on TEXT,
  next_visit_on TEXT,
  ended_on TEXT,
  outcome TEXT,
  next_planned_id TEXT,                        -- the planned visit made for the next visit
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_tprog_customer ON termite_programs(customer_id, status);
