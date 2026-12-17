-- Update 94: a value for each job (including GST), separate from quotes and invoices. Also copied to the HighLevel opportunity.
ALTER TABLE job_records ADD COLUMN job_value_cents INTEGER;
ALTER TABLE job_records ADD COLUMN job_value_note TEXT;
ALTER TABLE job_records ADD COLUMN job_value_by TEXT;
ALTER TABLE job_records ADD COLUMN job_value_at TEXT;
