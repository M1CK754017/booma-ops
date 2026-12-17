-- Update 104: subcontractors set their own available dates from a private link (no sign-in).
ALTER TABLE subcontractors ADD COLUMN avail_token_hash TEXT;   -- sha256 of the link's secret part (the link itself isn't stored)
ALTER TABLE subcontractors ADD COLUMN avail_link_at TEXT;      -- when the current link was made
CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_avail_token ON subcontractors(avail_token_hash);
