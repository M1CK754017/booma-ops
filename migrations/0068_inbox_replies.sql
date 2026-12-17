-- Update 123: replies sent from Booma's Inbox (through the business's own mailbox), and the Reply-To of each email.
ALTER TABLE inbox_messages ADD COLUMN reply_to TEXT;

CREATE TABLE IF NOT EXISTS inbox_replies (
  id           TEXT PRIMARY KEY,
  message_id   TEXT NOT NULL,           -- inbox_messages.id it answers
  mailbox      TEXT NOT NULL,           -- sent from
  to_addr      TEXT NOT NULL,
  cc_addr      TEXT,
  subject      TEXT,
  body         TEXT,                    -- what was typed (plain text)
  rfc_id       TEXT,                    -- Message-ID of the sent email
  saved_to_sent INTEGER NOT NULL DEFAULT 0,
  note         TEXT,                    -- e.g. why the copy couldn't go in Sent
  sent_by      TEXT,
  sent_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_inbox_replies_msg ON inbox_replies (message_id);
