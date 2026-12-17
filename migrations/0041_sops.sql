-- Update 78: Standard Operating Procedures that the team reads and signs once (not on every job).
-- An SOP has a working copy (draft_*) that admin/office edit; publishing freezes it as a numbered version.
-- A signature is for one version. needs_resign = 0 marks a small fix (spelling, layout): signatures on the
-- previous version still count. Signatures are never changed or deleted; each has a SHA-256 over what was signed.

CREATE TABLE sops (
  id            TEXT PRIMARY KEY,
  key           TEXT UNIQUE,                 -- starter SOPs: their key in src/sops/starter.js
  ref           TEXT NOT NULL DEFAULT '',    -- "SOP 04"
  sort          INTEGER NOT NULL DEFAULT 0,
  draft_title   TEXT NOT NULL,
  draft_body    TEXT NOT NULL DEFAULT '',
  draft_updated_at TEXT,
  draft_updated_by TEXT REFERENCES users(id),
  archived_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sop_versions (
  id            TEXT PRIMARY KEY,
  sop_id        TEXT NOT NULL REFERENCES sops(id),
  version       INTEGER NOT NULL,
  ref           TEXT NOT NULL DEFAULT '',
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  needs_resign  INTEGER NOT NULL DEFAULT 1,
  change_note   TEXT,
  hash          TEXT NOT NULL,               -- SHA-256 of ref + title + body
  published_by  TEXT REFERENCES users(id),
  published_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (sop_id, version)
);

CREATE TABLE sop_signoffs (
  id            TEXT PRIMARY KEY,
  sop_id        TEXT NOT NULL REFERENCES sops(id),
  version_id    TEXT NOT NULL REFERENCES sop_versions(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  typed_name    TEXT NOT NULL,
  statement     TEXT NOT NULL,               -- the exact words agreed to
  signature_key TEXT NOT NULL,               -- R2: sop-signatures/<id>.png
  signed_at     TEXT NOT NULL,
  ip            TEXT,
  user_agent    TEXT,
  signed_by     TEXT REFERENCES users(id),   -- the real user when signed through View as (admin) – such signatures are refused
  hash          TEXT NOT NULL,               -- SHA-256 of version hash + user + name + time + signature image
  UNIQUE (version_id, user_id)
);
CREATE INDEX idx_sop_signoffs_user ON sop_signoffs(user_id);
CREATE INDEX idx_sop_versions_sop ON sop_versions(sop_id, version);

-- Who has to sign: everyone active by default; admin can mark someone (e.g. a bookkeeper) as not needing to.
ALTER TABLE users ADD COLUMN sops_required INTEGER NOT NULL DEFAULT 1;
