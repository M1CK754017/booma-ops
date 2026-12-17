-- Update 110: several reports or jobs on one invoice (e.g. a month of work for a subcontract company),
-- "No invoice needed" for a report or job, and invoices made out to a subcontract company.
CREATE TABLE IF NOT EXISTS invoice_links (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id     TEXT NOT NULL REFERENCES invoices(id),
  submission_id  TEXT,
  appointment_id TEXT,
  linked_by      TEXT,
  linked_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (submission_id IS NOT NULL OR appointment_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS invoice_links_invoice ON invoice_links (invoice_id);
CREATE INDEX IF NOT EXISTS invoice_links_sub ON invoice_links (submission_id);
CREATE INDEX IF NOT EXISTS invoice_links_appt ON invoice_links (appointment_id);

CREATE TABLE IF NOT EXISTS invoice_waivers (
  id             TEXT PRIMARY KEY,
  submission_id  TEXT,
  appointment_id TEXT,
  reason         TEXT NOT NULL,       -- warranty / followup / included / billed_elsewhere / other
  note           TEXT,
  created_by     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (submission_id IS NOT NULL OR appointment_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_waivers_sub ON invoice_waivers (submission_id) WHERE submission_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS invoice_waivers_appt ON invoice_waivers (appointment_id) WHERE appointment_id IS NOT NULL;

ALTER TABLE invoices ADD COLUMN company_id TEXT;
ALTER TABLE companies ADD COLUMN xero_contact_id TEXT;
