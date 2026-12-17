-- Update 88: map and "who's nearby". Where each job address is, looked up once (Queensland address service, or the suburb).
CREATE TABLE IF NOT EXISTS geo_cache (
  addr_key   TEXT PRIMARY KEY,      -- the address, upper case, spaces and commas tidied
  lat        REAL,
  lng        REAL,
  quality    TEXT NOT NULL,         -- 'exact' (the house), 'street', 'suburb' (middle of the suburb), 'none' (not found)
  label      TEXT,                  -- what the address service matched
  looked_at  TEXT NOT NULL
);
