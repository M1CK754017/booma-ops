-- Update 26: short customer links (app.../r/K7QX2MPA) for reports and quotes.
CREATE TABLE short_links (
  code        TEXT PRIMARY KEY,              -- 8 characters, no look-alike letters
  kind        TEXT NOT NULL CHECK (kind IN ('report','quote')),
  target_id   TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  last_opened TEXT,
  opens       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_short_links_target ON short_links(kind, target_id);

-- "Turn off the customer link": also stops older long links issued before this time.
CREATE TABLE link_revocations (
  kind        TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  revoked_at  TEXT NOT NULL,
  PRIMARY KEY (kind, target_id)
);

-- Wrong-code attempts per visitor per hour, so codes can't be guessed.
CREATE TABLE link_misses (
  ip     TEXT NOT NULL,
  hour   TEXT NOT NULL,
  n      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, hour)
);
