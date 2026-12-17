-- Update 61: private calendar links (phone calendars subscribe to each person's booked jobs).
ALTER TABLE users ADD COLUMN calendar_token TEXT;   -- random, secret; reset makes a new one (the old link stops working)
CREATE UNIQUE INDEX IF NOT EXISTS users_calendar_token ON users(calendar_token);
