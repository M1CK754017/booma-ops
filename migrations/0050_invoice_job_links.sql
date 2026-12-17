-- Update 93: link an invoice to a job at any time (also after it's sent to Xero), from the invoice or from the job.
ALTER TABLE invoices ADD COLUMN job_linked_by TEXT;
ALTER TABLE invoices ADD COLUMN job_linked_at TEXT;
