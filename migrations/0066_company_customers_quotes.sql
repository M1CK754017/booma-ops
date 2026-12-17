-- Update 121: customers that belong to a company Booma subcontracts for (e.g. Conquest's customers – no marketing from Booma),
-- and reports that recommend treatment but don't need a quote from Booma.

ALTER TABLE customers ADD COLUMN owner_company_id TEXT;   -- companies.id when the customer is that company's, not Booma's
ALTER TABLE customers ADD COLUMN owner_set_at TEXT;
ALTER TABLE customers ADD COLUMN owner_set_by TEXT;
CREATE INDEX IF NOT EXISTS idx_customers_owner ON customers(owner_company_id);

CREATE TABLE IF NOT EXISTS quote_waivers (
  submission_id  TEXT PRIMARY KEY,
  reason         TEXT NOT NULL,   -- company | declined | quoted_elsewhere | other
  note           TEXT,
  created_by     TEXT,
  created_at     TEXT NOT NULL
);
