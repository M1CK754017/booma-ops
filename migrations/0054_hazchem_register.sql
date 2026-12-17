-- Update 100: hazardous chemicals register – the safety data sheet (SDS) and label for each product, readable from the phone.
-- WHS Regulation 2011 (Qld) s 346: keep a register of hazardous chemicals used, handled or stored (a list with the current SDS
-- for each), kept up to date and readily available to workers.
CREATE TABLE IF NOT EXISTS product_docs (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL REFERENCES products(id),
  kind        TEXT NOT NULL CHECK (kind IN ('sds','label')),
  file_key    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER,
  issued_on   TEXT,            -- the SDS's issue / revision date (from the SDS itself)
  title       TEXT,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL,
  replaced_at TEXT             -- set when a newer one of the same kind is uploaded (old ones are kept)
);
CREATE INDEX IF NOT EXISTS idx_product_docs ON product_docs(product_id, kind, replaced_at);

ALTER TABLE products ADD COLUMN hazard_class TEXT;      -- e.g. "Flammable liquid Cat 3; Eye irritation Cat 2A" (SDS section 2)
ALTER TABLE products ADD COLUMN dg_class TEXT;          -- dangerous goods class, e.g. "3" (SDS section 14), blank if not DG
ALTER TABLE products ADD COLUMN un_number TEXT;         -- e.g. "UN1993"
ALTER TABLE products ADD COLUMN storage_location TEXT;  -- e.g. "Locked chemical box – ute 1"
ALTER TABLE products ADD COLUMN qty_held TEXT;          -- usual largest amount held, e.g. "2 × 5 L"
ALTER TABLE products ADD COLUMN not_hazardous INTEGER NOT NULL DEFAULT 0; -- the SDS says it isn't a hazardous chemical (kept on the list, flagged)
