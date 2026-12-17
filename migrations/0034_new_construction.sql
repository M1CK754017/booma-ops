-- Update 58: New Construction certificate (AS 3660.1), Form 43, subcontractors.
CREATE TABLE IF NOT EXISTS subcontractors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,                 -- company name
  abn TEXT,
  contact_name TEXT,                  -- licensee / contact person (name in full)
  phone TEXT,
  mobile TEXT,
  email TEXT,
  postal_address TEXT,
  postal_suburb TEXT,
  postal_state TEXT,
  postal_postcode TEXT,
  pest_licence TEXT,                  -- pest management licence number(s)
  qbcc_class TEXT,                    -- e.g. Termite management – chemical
  qbcc_number TEXT,
  installers TEXT,                    -- their installer(s) and licence numbers
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
