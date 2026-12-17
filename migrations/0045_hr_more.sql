-- Update 83: HR parts 2–4 – workplace policies (signed like SOPs), training records, toolbox talks, leave, reviews and warnings.

-- Policies use the SOP system: a category tells them apart.
ALTER TABLE sops ADD COLUMN category TEXT NOT NULL DEFAULT 'sop';   -- 'sop' | 'policy'

CREATE TABLE training_records (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  course        TEXT NOT NULL,
  provider      TEXT,
  completed_on  TEXT,
  expires_on    TEXT,
  hours         REAL,
  notes         TEXT,
  file_key      TEXT,
  file_mime     TEXT,
  checked_by    TEXT,
  checked_at    TEXT,
  reminded_for  TEXT,
  created_by    TEXT,
  created_at    TEXT NOT NULL,
  archived_at   TEXT
);
CREATE INDEX idx_training_user ON training_records(user_id);

CREATE TABLE toolbox_talks (
  id           TEXT PRIMARY KEY,
  held_on      TEXT NOT NULL,
  topic        TEXT NOT NULL,
  notes        TEXT,                -- what was covered
  hazards      TEXT,                -- hazards or concerns the team raised
  actions      TEXT,                -- what will be done, by whom
  presenter_id TEXT REFERENCES users(id),
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT
);
CREATE TABLE toolbox_attendees (
  talk_id       TEXT NOT NULL REFERENCES toolbox_talks(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  signed_at     TEXT,
  typed_name    TEXT,
  signature_key TEXT,
  hash          TEXT,
  marked_by     TEXT,               -- presenter ticked them as there (no signature)
  PRIMARY KEY (talk_id, user_id)
);

CREATE TABLE leave_requests (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  kind           TEXT NOT NULL,     -- annual, personal, carers, compassionate, fdv, community, long_service, parental, unpaid, other
  start_date     TEXT NOT NULL,
  end_date       TEXT NOT NULL,
  part_day       TEXT NOT NULL DEFAULT 'full' CHECK (part_day IN ('full','am','pm','hours')),
  hours          REAL,
  note           TEXT,              -- the person's note (not shown in the schedule)
  status         TEXT NOT NULL CHECK (status IN ('requested','approved','declined','cancelled')),
  requested_at   TEXT NOT NULL,
  requested_by   TEXT,
  decided_by     TEXT,
  decided_at     TEXT,
  decision_note  TEXT,
  xero_leave_id  TEXT,              -- update 84
  xero_error     TEXT
);
CREATE INDEX idx_leave_user ON leave_requests(user_id, start_date);
CREATE INDEX idx_leave_dates ON leave_requests(status, start_date, end_date);

CREATE TABLE hr_reviews (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id),
  kind             TEXT NOT NULL,   -- probation, annual, checkin, warning_first, warning_final, other
  held_on          TEXT NOT NULL,
  summary          TEXT,
  strengths        TEXT,
  improve          TEXT,
  goals            TEXT,
  outcome          TEXT,            -- probation: passed / extended / ended
  happened         TEXT,            -- warnings: the facts
  expected         TEXT,            -- what must change
  by_when          TEXT,
  consequence      TEXT,
  reason_explained INTEGER NOT NULL DEFAULT 0,  -- told the reason and given a chance to respond
  support_offered  INTEGER NOT NULL DEFAULT 0,  -- told they could bring a support person
  their_response   TEXT,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','shared','acknowledged')),
  shared_at        TEXT,
  ack_at           TEXT,
  ack_typed_name   TEXT,
  ack_signature_key TEXT,
  ack_comment      TEXT,
  ack_hash         TEXT,
  created_by       TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT
);
CREATE INDEX idx_reviews_user ON hr_reviews(user_id, held_on);
