-- Update 31: two-step sign-in (authenticator app codes) for everyone.
ALTER TABLE users ADD COLUMN totp_secret TEXT;          -- encrypted; null until set up
ALTER TABLE users ADD COLUMN totp_enabled_at TEXT;
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;    -- stops the same code being used twice

-- Single-use backup codes (only their hashes are stored).
CREATE TABLE backup_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_backup_codes_user ON backup_codes(user_id);

-- "Remember this phone for 30 days".
CREATE TABLE trusted_devices (
  id         TEXT PRIMARY KEY,                -- SHA-256 of the cookie token
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_trusted_devices_user ON trusted_devices(user_id);

-- Between the password and the code (10 minutes, 5 tries).
CREATE TABLE login_challenges (
  id             TEXT PRIMARY KEY,            -- SHA-256 of the cookie token
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode           TEXT NOT NULL CHECK (mode IN ('code','setup','codes')),
  pending_secret TEXT,                        -- encrypted, during first-time setup
  next           TEXT,
  attempts       INTEGER NOT NULL DEFAULT 0,
  expires_at     TEXT NOT NULL
);
