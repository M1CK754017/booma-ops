-- Update 116: Customers report. HighLevel details Booma keeps so the report can filter on them.
ALTER TABLE customers ADD COLUMN customer_type TEXT;   -- HighLevel "Customer type" field (Residential, Commercial, Property Manager…)
ALTER TABLE customers ADD COLUMN ghl_tags TEXT;        -- JSON list of the contact's HighLevel tags
ALTER TABLE customers ADD COLUMN ghl_added_at TEXT;    -- when the contact was added in HighLevel
ALTER TABLE customers ADD COLUMN dnd INTEGER;          -- 1 = "Do not disturb" set in HighLevel (no bulk texts)
ALTER TABLE customers ADD COLUMN ghl_synced_at TEXT;   -- last time these were read from HighLevel
