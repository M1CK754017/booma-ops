-- Update 27: site notes, jobs linked to paperwork, archiving, invoice reminders.

-- Staff-only notes about a site (gate codes, dogs, access). Never shown to customers.
ALTER TABLE customers ADD COLUMN site_notes TEXT;
ALTER TABLE customers ADD COLUMN site_notes_updated_at TEXT;

-- Which HighLevel job (appointment) a quote, report or invoice belongs to.
ALTER TABLE job_records ADD COLUMN quote_id TEXT;
ALTER TABLE form_submissions ADD COLUMN appointment_id TEXT;
ALTER TABLE invoices ADD COLUMN appointment_id TEXT;
ALTER TABLE invoice_drafts ADD COLUMN appointment_id TEXT;
CREATE INDEX idx_submissions_appt ON form_submissions(appointment_id);
CREATE INDEX idx_invoices_appt ON invoices(appointment_id);

-- Archiving (done in error): hidden from lists, kept on record, can be restored (invoices: voided in Xero).
ALTER TABLE form_submissions ADD COLUMN archived_at TEXT;
ALTER TABLE form_submissions ADD COLUMN archived_by TEXT;
ALTER TABLE form_submissions ADD COLUMN archive_reason TEXT;
ALTER TABLE quotes ADD COLUMN archived_at TEXT;
ALTER TABLE quotes ADD COLUMN archived_by TEXT;
ALTER TABLE quotes ADD COLUMN archive_reason TEXT;
ALTER TABLE invoices ADD COLUMN archived_at TEXT;
ALTER TABLE invoices ADD COLUMN archived_by TEXT;
ALTER TABLE invoices ADD COLUMN archive_reason TEXT;

-- Overdue reminders sent.
ALTER TABLE invoices ADD COLUMN reminded_at TEXT;
ALTER TABLE invoices ADD COLUMN reminder_count INTEGER NOT NULL DEFAULT 0;

-- Rebook messages sent from the services due list.
ALTER TABLE customers ADD COLUMN rebook_sent_at TEXT;
