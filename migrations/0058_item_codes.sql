-- Update 105: one item list across Booma, Xero, Stripe and Square (Michael, 13 Dec 2026). Xero holds the master list; each
-- item's code (e.g. BPC-TI) ties a sale together everywhere. Quote/invoice lines carry the code in their JSON (itemCode).
ALTER TABLE services ADD COLUMN item_code TEXT;       -- e.g. BPC-TI (same as Xero's item code)
ALTER TABLE services ADD COLUMN sales_account TEXT;   -- Xero account code for this item's income, e.g. 1002 (blank = the default)
ALTER TABLE services ADD COLUMN pricing_basis TEXT;   -- fixed, from, indicative, quoted, per_unit
ALTER TABLE services ADD COLUMN division TEXT;        -- e.g. Booma Pest Control
ALTER TABLE services ADD COLUMN xero_item_id TEXT;    -- set once the item is matched to a Xero item (only then is ItemCode sent)
ALTER TABLE services ADD COLUMN synced_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_services_item_code ON services(item_code) WHERE item_code IS NOT NULL;
