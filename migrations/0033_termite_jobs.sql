-- Update 57: termite job types, building details on jobs, builder customers.
ALTER TABLE job_records ADD COLUMN termite_type TEXT;   -- installation | preconstruction | active
ALTER TABLE job_records ADD COLUMN building TEXT;       -- JSON: owner, builder contact, certifier, approval number, lot/plan
ALTER TABLE customers ADD COLUMN is_builder INTEGER NOT NULL DEFAULT 0;
