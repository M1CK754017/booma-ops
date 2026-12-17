-- Update 81: weekly research for social posts.
-- Every Monday morning Booma looks at what jobs are coming in, the week's weather, what local competitors have added to
-- their websites and what people search for, then asks the AI for post ideas, search phrases and hashtags.
-- Only suburbs and job counts are used – never a customer's name or address.

CREATE TABLE social_research (
  id          TEXT PRIMARY KEY,
  week        TEXT NOT NULL,                 -- Monday of the week (Brisbane), YYYY-MM-DD
  status      TEXT NOT NULL CHECK (status IN ('ok','partial','failed')),
  reason      TEXT NOT NULL DEFAULT 'weekly', -- weekly | manual
  inputs_json TEXT,                          -- what Booma looked at (jobs, weather, competitors, searches)
  result_json TEXT,                          -- summary, ideas, search phrases, hashtags, competitor notes, what to film
  notes       TEXT,                          -- what couldn't be reached
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_social_research_week ON social_research(week, created_at);

-- Pages seen on each competitor's website, so next week's research can tell what's new.
CREATE TABLE social_competitor_pages (
  site        TEXT NOT NULL,                 -- competitor website host, e.g. example.com.au
  url         TEXT NOT NULL,
  title       TEXT,
  description TEXT,
  heading     TEXT,
  lastmod     TEXT,
  first_seen  TEXT NOT NULL,
  checked_at  TEXT,                          -- when the title/heading were last read
  PRIMARY KEY (site, url)
);
