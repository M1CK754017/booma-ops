-- Companies Michael subcontracts for. A report can be issued under one of them instead of Booma:
-- their logo, colours and details replace Booma's, and sending emails the PDF to the company.
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  abn TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  report_email TEXT NOT NULL,          -- where reports are emailed (as a PDF)
  logo_key TEXT,                       -- R2 key; a new key per upload so issued reports keep the logo they had
  logo_type TEXT,
  brand_colour TEXT NOT NULL DEFAULT '#159447',
  accent_colour TEXT NOT NULL DEFAULT '#f2b300',
  ghl_contact_id TEXT,                 -- HighLevel contact used to email them (tagged booma-partner)
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

ALTER TABLE form_submissions ADD COLUMN company_id TEXT;

-- List options that start ticked when their question appears on a report (e.g. the usual reasons
-- access was hindered: wall and floor coverings, furniture and stored items). Changeable in Settings › Lists.
ALTER TABLE option_lists ADD COLUMN ticked_default INTEGER NOT NULL DEFAULT 0;
UPDATE option_lists SET ticked_default = 1 WHERE list_key = 'termite_access_reasons' AND value IN ('Wall and floor coverings', 'Furniture and stored items');
