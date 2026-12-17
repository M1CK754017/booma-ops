-- Update 70: technicians' work day (time, travel, job steps), vehicles and the vehicle logbook.

-- Vehicles. ownership: company (Booma's – logbook for the business's tax/FBT records) or personal (the driver's own car –
-- kilometres for reimbursement / their own claim). assigned_user_id: the technician it's allocated to (pre-selected at Start day).
CREATE TABLE IF NOT EXISTS vehicles (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,              -- e.g. "Ute 1"
  rego             TEXT NOT NULL,
  make             TEXT,
  model            TEXT,
  year             INTEGER,
  engine           TEXT,                       -- engine capacity, e.g. "2.8 L" (the ATO asks for it)
  ownership        TEXT NOT NULL DEFAULT 'company',
  owner_user_id    TEXT REFERENCES users(id),  -- personal cars: whose car it is
  assigned_user_id TEXT REFERENCES users(id),
  odometer         INTEGER,                    -- the last reading recorded
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT
);

-- One row per technician per work day (Brisbane date). The odometer readings at the start and end of the day make the
-- logbook journey for that day; kilometres between one day's end and the vehicle's next start are private / not recorded.
CREATE TABLE IF NOT EXISTS work_days (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  date         TEXT NOT NULL,                  -- YYYY-MM-DD, Brisbane
  vehicle_id   TEXT REFERENCES vehicles(id),
  odo_start    INTEGER,
  odo_end      INTEGER,
  started_at   TEXT NOT NULL,
  ended_at     TEXT,
  notes        TEXT,
  created_by   TEXT REFERENCES users(id),      -- an admin, when done on the technician's behalf
  updated_at   TEXT,
  UNIQUE (user_id, date)
);
CREATE INDEX IF NOT EXISTS idx_work_days_vehicle ON work_days(vehicle_id, date);

-- Every tap: day_start, travel (On my way), arrive, job_start, job_finish, break_start, break_end, day_end.
-- lat/lng: the phone's location at the tap, when the technician allowed it. Changed times keep the original and a reason.
CREATE TABLE IF NOT EXISTS time_events (
  id             TEXT PRIMARY KEY,
  day_id         TEXT NOT NULL REFERENCES work_days(id),
  user_id        TEXT NOT NULL REFERENCES users(id),
  kind           TEXT NOT NULL,
  at             TEXT NOT NULL,
  appointment_id TEXT,
  job_label      TEXT,                         -- customer / suburb at the time, for the logbook and timesheet
  lat            REAL,
  lng            REAL,
  accuracy       REAL,
  created_by     TEXT REFERENCES users(id),    -- an admin, when tapped on the technician's behalf
  original_at    TEXT,                         -- set when the time was changed
  edit_reason    TEXT,
  edited_by      TEXT REFERENCES users(id),
  edited_at      TEXT,
  deleted        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_time_events_day ON time_events(day_id, at);
CREATE INDEX IF NOT EXISTS idx_time_events_job ON time_events(appointment_id);
