-- Update 122: Inbox agent (watch only). Booma reads the business mailboxes over IMAP, sorts new email, alerts on leads.
-- Nothing in the mailboxes is changed. Settings (addresses, encrypted passwords) live in app_settings 'inbox'.

-- Where Booma is up to in each mailbox. A check only reads UIDNEXT; mail is fetched only when it changed.
CREATE TABLE IF NOT EXISTS inbox_state (
  mailbox          TEXT PRIMARY KEY,          -- the address, lower case
  uidvalidity      INTEGER,
  last_uid         INTEGER NOT NULL DEFAULT 0, -- newest INBOX message already read
  inbox_next       INTEGER NOT NULL DEFAULT 0, -- UIDNEXT seen when caught up (0 = more to read)
  sent_folder      TEXT,
  sent_uidvalidity INTEGER,
  sent_last_uid    INTEGER NOT NULL DEFAULT 0,
  sent_next        INTEGER NOT NULL DEFAULT 0,
  last_check_at    TEXT,
  last_ok_at       TEXT,
  last_error       TEXT,
  last_new_at      TEXT
);

-- One row per email (the same email reaching two mailboxes is one row).
CREATE TABLE IF NOT EXISTS inbox_messages (
  id            TEXT PRIMARY KEY,
  msg_key       TEXT NOT NULL UNIQUE,         -- Message-ID (or a hash when missing)
  mailbox       TEXT NOT NULL,                -- first mailbox it was seen in
  mailboxes     TEXT NOT NULL,                -- every mailbox, comma separated
  uid           INTEGER,
  received_at   TEXT NOT NULL,
  from_email    TEXT,
  from_name     TEXT,
  to_addr       TEXT,
  subject       TEXT,
  snippet       TEXT,                         -- trimmed text (no quoted history, no attachments), max 4000
  attachments   TEXT,                         -- attachment names, comma separated
  list_mail     INTEGER NOT NULL DEFAULT 0,   -- had List-Unsubscribe / bulk headers
  category      TEXT NOT NULL,                -- lead|customer|company|bills|marketing|notice|spam|internal|other
  how           TEXT NOT NULL,                -- rule|ai|manual|cap|ai_failed
  rule          TEXT,
  summary       TEXT,
  urgent        INTEGER NOT NULL DEFAULT 0,
  customer_id   TEXT,
  company_id    TEXT,
  contact_id    TEXT,
  lead_name     TEXT,
  lead_phone    TEXT,
  lead_email    TEXT,
  lead_suburb   TEXT,
  lead_service  TEXT,
  status        TEXT NOT NULL DEFAULT 'open', -- open (needs a reply) | replied | done | filed
  replied_at    TEXT,
  done_at       TEXT,
  done_by       TEXT,
  task_id       TEXT,
  alert_state   TEXT,                         -- pending|sent|failed|off
  alerted_at    TEXT,
  alert_error   TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_inbox_messages_received ON inbox_messages (received_at);
CREATE INDEX IF NOT EXISTS idx_inbox_messages_cat ON inbox_messages (category, status);
CREATE INDEX IF NOT EXISTS idx_inbox_messages_from ON inbox_messages (from_email);

-- Checks, emails read and AI runs per Brisbane day (shown on the Inbox screen; the AI cap uses it).
CREATE TABLE IF NOT EXISTS inbox_usage (
  day     TEXT PRIMARY KEY,
  checks  INTEGER NOT NULL DEFAULT 0,
  fetched INTEGER NOT NULL DEFAULT 0,
  ai      INTEGER NOT NULL DEFAULT 0
);
