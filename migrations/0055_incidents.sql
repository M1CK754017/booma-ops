-- Update 101: incident and near-miss reports.
-- WHS Act 2011 (Qld) s 38: notify Workplace Health and Safety Queensland immediately of a notifiable incident (death, serious injury
-- or illness – incl. medical treatment within 48 hours of exposure to a substance – or a dangerous incident); keep the record 5 years.
-- Medicines and Poisons (Pest Management Activities) Regulation 2021 s 49: an exposure, spillage or other release of a pesticide or
-- fumigant likely to require medical treatment – notify the chief executive (Queensland Health) as soon as practicable and no later
-- than 1 business day after; if notified orally, written notice within 7 days. s 58(b)/62: business keeps a record, 5 years.
CREATE TABLE IF NOT EXISTS incidents (
  id              TEXT PRIMARY KEY,
  number          TEXT UNIQUE,              -- INC-0001
  kind            TEXT NOT NULL,            -- injury, exposure, spill, near_miss, vehicle, property, other
  occurred_at     TEXT NOT NULL,            -- ISO time it happened
  location        TEXT,
  appointment_id  TEXT,
  customer_id     TEXT,
  reported_by     TEXT NOT NULL,
  people          TEXT,                     -- who was involved / hurt (names, staff or public)
  description     TEXT NOT NULL,
  injury          TEXT,                     -- injury or symptoms
  treatment       TEXT NOT NULL DEFAULT 'none', -- none, first_aid, doctor, hospital, death
  products        TEXT,                     -- JSON [{productId, name}] or typed names
  chemical        INTEGER NOT NULL DEFAULT 0, -- a pesticide or fumigant was involved (exposure/spill/release)
  dangerous       INTEGER NOT NULL DEFAULT 0, -- uncontrolled escape/spill, fire, explosion etc. with serious risk to someone
  actions         TEXT,                     -- what was done straight away
  cause           TEXT,
  prevention      TEXT,                     -- what will stop it happening again
  whsq_needed     INTEGER NOT NULL DEFAULT 0,
  whsq_notified_at TEXT, whsq_ref TEXT, whsq_by TEXT,
  qh_needed       INTEGER NOT NULL DEFAULT 0,
  qh_due          TEXT,                     -- date: 1 business day after
  qh_notified_at  TEXT, qh_method TEXT, qh_ref TEXT, qh_by TEXT,
  qh_written_due  TEXT,                     -- date: 7 days after, if told by phone
  qh_written_at   TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_at TEXT, closed_by TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status, occurred_at);
CREATE TABLE IF NOT EXISTS incident_photos (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id), file_key TEXT NOT NULL, mime TEXT NOT NULL,
  uploaded_by TEXT, uploaded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS incident_log (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, by_user TEXT, at TEXT NOT NULL
);
