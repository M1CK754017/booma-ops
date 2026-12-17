-- Sites (update 41): a customer can have several service addresses (e.g. home and business), each with its
-- own site contact (e.g. a site manager) and site notes. The customer stays the bill payer and HighLevel contact.
CREATE TABLE IF NOT EXISTS customer_sites (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL DEFAULT '',          -- e.g. "Home", "Smith's Bakery"
  address TEXT NOT NULL DEFAULT '',
  contact_name TEXT,                      -- site contact, if not the customer
  contact_role TEXT,                      -- e.g. "Site manager"
  contact_phone TEXT,
  contact_email TEXT,
  contact_ghl_id TEXT,                    -- HighLevel contact used for "on my way" texts (tagged site-contact)
  notes TEXT,                             -- site notes: staff only, never on customer documents
  notes_updated_at TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sites_customer ON customer_sites(customer_id);

-- Every existing customer gets a main site from their address and site notes.
INSERT OR IGNORE INTO customer_sites (id, customer_id, name, address, notes, notes_updated_at, is_primary)
  SELECT 'site_' || id, id, 'Main', COALESCE(address, ''), site_notes, site_notes_updated_at, 1 FROM customers;

ALTER TABLE form_submissions ADD COLUMN site_id TEXT;
ALTER TABLE quotes ADD COLUMN site_id TEXT;
ALTER TABLE job_records ADD COLUMN site_id TEXT;
