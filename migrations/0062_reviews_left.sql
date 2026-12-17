-- Update 115: who has left a Google review, so they stop getting review requests.
ALTER TABLE customers ADD COLUMN review_left_at TEXT;     -- when Booma learned this customer left a review
ALTER TABLE customers ADD COLUMN review_left_how TEXT;    -- 'auto' (matched from HighLevel), 'picked' (chosen on Home) or 'manual' (button)

-- Reviews HighLevel tells Booma about (Review Received workflow → webhook). Unsure matches wait on Home.
CREATE TABLE IF NOT EXISTS review_events (
  id           TEXT PRIMARY KEY,
  reviewer     TEXT NOT NULL,
  rating       INTEGER,
  body         TEXT,
  source       TEXT,
  received_at  TEXT NOT NULL,
  customer_id  TEXT,          -- set once matched
  match_kind   TEXT,          -- 'auto', 'picked', 'none' (not a customer we asked)
  candidates   TEXT,          -- JSON [{id,name}] when unsure
  resolved_at  TEXT,
  resolved_by  TEXT,
  raw          TEXT
);
CREATE INDEX IF NOT EXISTS idx_review_events_open ON review_events(resolved_at, received_at);
