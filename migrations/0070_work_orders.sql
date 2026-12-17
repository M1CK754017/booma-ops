-- Update 126: job sheets from a company Booma works for (e.g. Conquest's ServicePRO "Technician job sheet" PDFs).
-- The Inbox (or an upload) hands them over; the office checks each job and taps Create.

CREATE TABLE IF NOT EXISTS work_orders (
  id               TEXT PRIMARY KEY,
  company_id       TEXT,
  source           TEXT NOT NULL DEFAULT 'email',   -- email | upload
  inbox_message_id TEXT,
  subject          TEXT,
  received_at      TEXT,
  status           TEXT NOT NULL DEFAULT 'open',    -- open | done
  note             TEXT,
  created_by       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_orders_inbox ON work_orders(inbox_message_id) WHERE inbox_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS work_order_files (
  id            TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL,
  name          TEXT,
  r2_key        TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'other',      -- jobsheet | invoice | other
  pages         INTEGER,
  readable      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_work_order_files_wo ON work_order_files(work_order_id);

CREATE TABLE IF NOT EXISTS work_order_jobs (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL,
  company_id     TEXT,
  job_number     TEXT,                              -- the company's own job number, e.g. 26345/1
  file_id        TEXT,
  page           INTEGER,
  data           TEXT NOT NULL,                     -- what was read from the sheet (JSON)
  status         TEXT NOT NULL DEFAULT 'new',       -- new | created | skipped | duplicate | changed
  customer_id    TEXT,
  contact_id     TEXT,
  appointment_id TEXT,
  invoice_file_id TEXT,
  invoice_pages  TEXT,
  note           TEXT,
  done_by        TEXT,
  done_at        TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_work_order_jobs_wo ON work_order_jobs(work_order_id);
CREATE INDEX IF NOT EXISTS idx_work_order_jobs_number ON work_order_jobs(company_id, job_number);
CREATE INDEX IF NOT EXISTS idx_work_order_jobs_appt ON work_order_jobs(appointment_id);
