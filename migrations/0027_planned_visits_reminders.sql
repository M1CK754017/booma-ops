-- Update 48: planned visits (recurring jobs are booked one at a time), reminder rules, reminder history and tasks.

-- The future visits of a recurring series. Only the first job is booked in HighLevel; the rest wait here until
-- the office books them (Book on the schedule / To do), which creates the HighLevel appointment then.
CREATE TABLE IF NOT EXISTS planned_visits (
  id TEXT PRIMARY KEY,
  series_id TEXT REFERENCES job_series(id),
  series_index INTEGER,
  contact_id TEXT NOT NULL,                   -- HighLevel contact
  customer_id TEXT,
  site_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  calendar_id TEXT,
  technician_id TEXT,
  date TEXT NOT NULL,                         -- planned date (Brisbane)
  start_time TEXT NOT NULL DEFAULT '08:00',
  duration_min INTEGER NOT NULL DEFAULT 60,
  address TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','booked','skipped','cancelled')),
  appointment_id TEXT,                        -- set when booked
  booked_at TEXT,
  booked_by TEXT,
  confirm_code TEXT UNIQUE,                   -- /v/<code>: "That date works" / "Please call me"
  confirm_response TEXT,                      -- works | call
  confirm_note TEXT,
  confirm_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_planned_date ON planned_visits(status, date);
CREATE INDEX IF NOT EXISTS idx_planned_contact ON planned_visits(contact_id);
CREATE INDEX IF NOT EXISTS idx_planned_series ON planned_visits(series_id, series_index);

-- Settings › Reminders.
CREATE TABLE IF NOT EXISTS reminder_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  job_type TEXT NOT NULL DEFAULT 'all',       -- all | general-pest | rodent | termite-inspection | termite-management | commercial
  recurring TEXT NOT NULL DEFAULT 'any',      -- any | recurring | one-off
  anchor TEXT NOT NULL CHECK (anchor IN ('before_planned','before_job','after_job','service_due')),
  offset_value INTEGER NOT NULL DEFAULT 1,
  offset_unit TEXT NOT NULL DEFAULT 'days' CHECK (offset_unit IN ('hours','days','weeks','months')),
  send_time TEXT NOT NULL DEFAULT '09:00',
  action TEXT NOT NULL DEFAULT 'sms' CHECK (action IN ('sms','email','sms_email','task')),
  recipient TEXT NOT NULL DEFAULT 'customer', -- customer | site (site contact when the site has one)
  skip_if_booked INTEGER NOT NULL DEFAULT 1,  -- after a job / service due: not if another job is booked or planned
  ghl_task INTEGER NOT NULL DEFAULT 0,        -- tasks: also create a HighLevel task
  ghl_assignee TEXT,
  subject TEXT,
  message TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Each rule acts once per visit/job/service (target_key), so a reminder is never sent twice.
CREATE TABLE IF NOT EXISTS reminder_log (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  target_key TEXT NOT NULL,
  customer_id TEXT,
  contact_id TEXT,
  appointment_id TEXT,
  planned_id TEXT,
  action TEXT,
  status TEXT NOT NULL DEFAULT 'sending',     -- sending | sent | failed | skipped
  detail TEXT,
  due_at TEXT,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reminder_once ON reminder_log(rule_id, target_key);
CREATE INDEX IF NOT EXISTS idx_reminder_customer ON reminder_log(customer_id, sent_at);

-- To do (Home board): from reminder rules, customer replies on the confirm page, or added by hand.
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  detail TEXT,
  customer_id TEXT,
  contact_id TEXT,
  planned_id TEXT,
  appointment_id TEXT,
  rule_id TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  ghl_task_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  done_at TEXT,
  done_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_open ON tasks(status, due_date);

-- Reminders start paused so the rules can be checked first (Settings › Reminders › Turn reminders on).
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('reminders_on', '0');

-- Starter rules (all editable).
INSERT OR IGNORE INTO reminder_rules (id, name, job_type, recurring, anchor, offset_value, offset_unit, send_time, action, subject, message, sort) VALUES
 ('rr_visit14', 'Recurring visit coming up', 'all', 'recurring', 'before_planned', 14, 'days', '09:00', 'sms_email',
  'Your {service} is due around {date}',
  'Hi {first name}, it''s {business}. Your {service} is due around {date}. We''ll be in touch to lock in a time. Does that date suit? {confirm link} Or call us on {phone}.', 10),
 ('rr_visit7', 'Book the recurring visit', 'all', 'recurring', 'before_planned', 7, 'days', '08:00', 'task', NULL,
  'Book {first name}''s {service} (planned for {date}).', 20),
 ('rr_job24', 'Reminder the day before', 'all', 'any', 'before_job', 24, 'hours', '09:00', 'sms', NULL,
  'Hi {first name}, a reminder that {technician} from {business} is booked for {time} on {date} at {address}. Questions? Call {phone}.', 30),
 ('rr_rodent4w', 'Rodent follow-up / bait check', 'rodent', 'any', 'after_job', 4, 'weeks', '08:00', 'task', NULL,
  'Rodent follow-up / bait check due for {first name} ({address}).', 40),
 ('rr_pest11m', 'Annual general pest due', 'general-pest', 'one-off', 'after_job', 11, 'months', '09:00', 'sms_email',
  'Your annual pest control is due',
  'Hi {first name}, it''s {business}. It''s nearly 12 months since your last {service}. Reply or call {phone} to book your next one.', 50),
 ('rr_termite11m', 'Annual termite inspection due', 'termite-inspection', 'any', 'after_job', 11, 'months', '09:00', 'sms_email',
  'Your annual termite inspection is due',
  'Hi {first name}, it''s {business}. Your annual termite inspection is due next month (Australian Standard AS 3660.2 recommends one at least every 12 months). Reply or call {phone} to book.', 60);
