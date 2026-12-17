-- Update 84: payroll in Booma, sent to Xero Payroll (AU). Booma never posts a pay run – the owner reviews and posts it in Xero.
-- Tax file numbers, bank and super details are encrypted (AES-GCM) only until they're sent to Xero, then wiped; Booma keeps the
-- last 3 digits so people can check what's on file (Privacy (Tax File Number) Rule 2015: collect only for payroll, protect, destroy).

CREATE TABLE payroll_employees (
  user_id            TEXT PRIMARY KEY REFERENCES users(id),
  xero_employee_id   TEXT,
  pay_basis          TEXT CHECK (pay_basis IN ('hourly','salary')),
  hourly_rate        REAL,
  annual_salary      REAL,
  hours_per_week     REAL,
  earnings_rate_id   TEXT,              -- override of the ordinary rate in Settings
  pending_details    TEXT,              -- encrypted JSON (tax declaration, bank, super) until sent to Xero
  details_given_at   TEXT,
  details_signed     TEXT,              -- typed name on the declaration
  tfn_last3          TEXT,
  tfn_exemption      TEXT,
  bank_last3         TEXT,
  super_summary      TEXT,              -- e.g. "AustralianSuper (member …123)" or "Stapled fund – ask the ATO"
  sent_at            TEXT,
  sent_by            TEXT,
  last_error         TEXT,
  updated_at         TEXT
);

CREATE TABLE payroll_timesheets (
  user_id           TEXT NOT NULL REFERENCES users(id),
  period_start      TEXT NOT NULL,
  period_end        TEXT NOT NULL,
  lines_json        TEXT NOT NULL,      -- [{ rate, earningsRateId, units: [..per day] }]
  total_hours       REAL NOT NULL,
  xero_timesheet_id TEXT,
  sent_at           TEXT,
  sent_by           TEXT,
  error             TEXT,
  PRIMARY KEY (user_id, period_start)
);

CREATE TABLE payroll_runs (
  id             TEXT PRIMARY KEY,
  period_start   TEXT NOT NULL,
  period_end     TEXT NOT NULL,
  xero_payrun_id TEXT,
  status         TEXT,
  created_by     TEXT,
  created_at     TEXT NOT NULL,
  error          TEXT
);
