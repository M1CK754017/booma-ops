-- Update 51: termite management plans. Products (colour + print pattern + short code) and the plans themselves.
CREATE TABLE IF NOT EXISTS termite_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,                       -- 2–3 letters printed on the plan, e.g. TD, HG
  kind TEXT NOT NULL DEFAULT 'chemical' CHECK (kind IN ('chemical','physical','reticulation','bait')),
  colour TEXT NOT NULL DEFAULT '#15803d',
  pattern TEXT NOT NULL DEFAULT 'hatch',    -- what it looks like printed in black and white
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  rates TEXT,                               -- label rates for the product calculator (update 52)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT OR IGNORE INTO termite_products (id, name, code, kind, colour, pattern, sort) VALUES
  ('tp_termidor', 'Termidor HE', 'TD', 'chemical', '#15803d', 'hatch', 1),
  ('tp_biflex', 'Biflex', 'BF', 'chemical', '#c2410c', 'hatch-rev', 2),
  ('tp_homeguard', 'HomeGuard', 'HG', 'physical', '#1e3a8a', 'cross', 3),
  ('tp_greenzone', 'Greenzone', 'GZ', 'physical', '#4d7c0f', 'vertical', 4),
  ('tp_termseal', 'TermSeal', 'TS', 'physical', '#0f766e', 'horizontal', 5),
  ('tp_kordon', 'Kordon', 'KD', 'physical', '#7c2d12', 'dots', 6),
  ('tp_termimesh', 'TermiMesh', 'TM', 'physical', '#334155', 'solid', 7),
  ('tp_stone', 'Graded stone', 'GS', 'physical', '#78716c', 'stipple', 8),
  ('tp_termx', 'TermX reticulation', 'TX', 'reticulation', '#6d28d9', 'dashdot', 9);

CREATE TABLE IF NOT EXISTS termite_plans (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  number TEXT NOT NULL UNIQUE,              -- BPC-TP0001
  code TEXT NOT NULL UNIQUE,                -- customer link /tp/<code>
  customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT,
  appointment_id TEXT,                      -- the HighLevel job it's for
  quote_id TEXT,
  title TEXT,
  address TEXT,
  stage TEXT NOT NULL DEFAULT 'quoted' CHECK (stage IN ('quoted','treated')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final','void')),
  parent_id TEXT,                           -- the plan this version was copied from
  rev INTEGER NOT NULL DEFAULT 1,           -- stops two devices overwriting each other
  data TEXT NOT NULL,
  totals TEXT,
  created_by TEXT, updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finalised_at TEXT,
  emailed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_plans_customer ON termite_plans(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_plans_job ON termite_plans(appointment_id);
