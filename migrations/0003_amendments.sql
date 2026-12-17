-- Amending submitted reports: same report number, new revision, previous versions kept.

ALTER TABLE form_submissions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE form_submissions ADD COLUMN amended_at TEXT;

-- One row per superseded version (the version as it was before each amendment).
CREATE TABLE form_revisions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id  TEXT NOT NULL REFERENCES form_submissions(id) ON DELETE CASCADE,
  revision       INTEGER NOT NULL,
  data           TEXT NOT NULL,
  snapshot       TEXT,
  pdf_key        TEXT,
  submitted_at   TEXT,
  amended_at     TEXT,
  reopened_by    TEXT REFERENCES users(id),
  reopened_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (submission_id, revision)
);
