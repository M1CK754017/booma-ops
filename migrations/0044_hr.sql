-- Update 82: HR – staff files, licences and tickets, documents to sign or receive, start/leave checklists, subcontractors.
-- Fair Work: employee records kept 7 years and not altered except to correct an error – nothing here is deleted; changes are logged.

-- One HR file per staff member (a Booma user).
CREATE TABLE staff_profiles (
  user_id            TEXT PRIMARY KEY REFERENCES users(id),
  legal_name         TEXT,
  preferred_name     TEXT,
  date_of_birth      TEXT,
  mobile             TEXT,
  personal_email     TEXT,
  home_address       TEXT,
  emergency_name     TEXT,
  emergency_relation TEXT,
  emergency_phone    TEXT,
  job_title          TEXT,
  employment_type    TEXT CHECK (employment_type IN ('full_time','part_time','casual','fixed_term','apprentice','trainee')),
  award              TEXT,                   -- e.g. Pest Control Industry Award 2020 [MA000097]
  classification     TEXT,                   -- e.g. Licensed Pest Control Technician
  hours_note         TEXT,                   -- ordinary hours / days
  start_date         TEXT,
  probation_end      TEXT,
  fixed_term_end     TEXT,
  end_date           TEXT,
  end_reason         TEXT,
  admin_notes        TEXT,                   -- admin only
  updated_at         TEXT,
  updated_by         TEXT
);

-- Documents in a staff member's or subcontractor's file. File in R2 under hr/…, or a link (Fair Work statements).
CREATE TABLE hr_documents (
  id           TEXT PRIMARY KEY,
  owner_kind   TEXT NOT NULL CHECK (owner_kind IN ('staff','sub')),
  owner_id     TEXT NOT NULL,
  kind         TEXT NOT NULL,              -- contract, offer, fwis, ceis, ftcis, position, policy, certificate, insurance, licence, other
  title        TEXT NOT NULL,
  file_key     TEXT,
  link_url     TEXT,
  mime         TEXT,
  bytes        INTEGER,
  file_hash    TEXT,                       -- SHA-256 of the file as uploaded
  ack          TEXT NOT NULL DEFAULT 'none' CHECK (ack IN ('none','receive','sign')),
  note         TEXT,
  uploaded_by  TEXT,
  uploaded_at  TEXT NOT NULL,
  archived_at  TEXT,
  archived_by  TEXT
);
CREATE INDEX idx_hr_documents_owner ON hr_documents(owner_kind, owner_id);

-- A staff member receiving or signing a document. Never edited.
CREATE TABLE hr_acks (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES hr_documents(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  kind          TEXT NOT NULL CHECK (kind IN ('receive','sign')),
  statement     TEXT NOT NULL,
  typed_name    TEXT,
  signature_key TEXT,
  signed_at     TEXT NOT NULL,
  ip            TEXT,
  user_agent    TEXT,
  hash          TEXT NOT NULL,
  UNIQUE (document_id, user_id)
);

-- Licences, tickets and insurance, for staff and subcontractors.
CREATE TABLE hr_licences (
  id            TEXT PRIMARY KEY,
  owner_kind    TEXT NOT NULL CHECK (owner_kind IN ('staff','sub')),
  owner_id      TEXT NOT NULL,
  kind          TEXT NOT NULL,             -- pest, fumigation, qbcc, driver, first_aid, white_card, heights, confined, ewp, public_liability, workers_comp, other
  label         TEXT,                      -- for "other", or extra detail
  number        TEXT,
  classes       TEXT,                      -- licence classes / cover amount
  issuer        TEXT,
  issued_on     TEXT,
  expires_on    TEXT,                      -- empty = doesn't expire
  photo_key     TEXT,                      -- photo or PDF of the card/certificate
  photo_mime    TEXT,
  checked_by    TEXT,                      -- admin who checked it against the card/register
  checked_at    TEXT,
  reminded_for  TEXT,                      -- the last reminder sent: '60', '30', '7', 'expired'
  created_by    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT,
  archived_at   TEXT
);
CREATE INDEX idx_hr_licences_owner ON hr_licences(owner_kind, owner_id);
CREATE INDEX idx_hr_licences_expiry ON hr_licences(expires_on);

-- Ticks on the start and leaving checklists (automatic items are worked out, not stored).
CREATE TABLE hr_checklist (
  user_id   TEXT NOT NULL REFERENCES users(id),
  list      TEXT NOT NULL CHECK (list IN ('start','leave')),
  item      TEXT NOT NULL,
  done_at   TEXT NOT NULL,
  done_by   TEXT,
  note      TEXT,
  PRIMARY KEY (user_id, list, item)
);

-- Subcontractors' available dates.
CREATE TABLE sub_availability (
  sub_id   TEXT NOT NULL REFERENCES subcontractors(id),
  day      TEXT NOT NULL,                  -- YYYY-MM-DD
  status   TEXT NOT NULL CHECK (status IN ('available','unavailable')),
  note     TEXT,
  set_by   TEXT,
  set_at   TEXT NOT NULL,
  PRIMARY KEY (sub_id, day)
);

-- Who changed what in HR (records are corrected, never silently altered).
CREATE TABLE hr_log (
  id          TEXT PRIMARY KEY,
  owner_kind  TEXT NOT NULL,
  owner_id    TEXT NOT NULL,
  action      TEXT NOT NULL,
  detail      TEXT,
  by_user     TEXT,
  at          TEXT NOT NULL
);
CREATE INDEX idx_hr_log_owner ON hr_log(owner_kind, owner_id, at);

-- Reminders already raised (probation, casual statement at 12 months, fixed term ending) so each is raised once.
CREATE TABLE hr_reminders (
  key      TEXT PRIMARY KEY,
  task_id  TEXT,
  at       TEXT NOT NULL
);
