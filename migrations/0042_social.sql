-- Update 80: social media posts from job photos and videos.
-- A photo or video is taken against a job; Booma checks it for anything that identifies the customer or the address,
-- an admin approves each post, and Booma schedules it through HighLevel's Social Planner.
-- No customer name, street or house number is ever stored on a post – only the suburb.

CREATE TABLE social_media (
  id             TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL,              -- HighLevel appointment (the job)
  customer_id    TEXT REFERENCES customers(id),
  kind           TEXT NOT NULL CHECK (kind IN ('photo','video')),
  original_key   TEXT NOT NULL,              -- R2 social/<id>/original.(jpg|mp4) – private, never posted
  clean_key      TEXT,                       -- photo after blurring (re-encoded: no GPS/camera data)
  mime           TEXT NOT NULL,
  bytes          INTEGER NOT NULL DEFAULT 0,
  width          INTEGER,
  height         INTEGER,
  duration_s     REAL,
  suburb         TEXT,                       -- the only place information that may be used
  service        TEXT,                       -- e.g. "General pest", from the job/report
  note           TEXT,                       -- technician's note ("German cockroaches behind the fridge")
  privacy_status TEXT NOT NULL DEFAULT 'pending' CHECK (privacy_status IN ('pending','clear','found','checked','failed')),
  privacy_json   TEXT,                       -- what the AI found: [{label, box:[x1,y1,x2,y2] 0–1, t (video seconds), blur}]
  status         TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','ready','done','rejected')),
  uploaded_by    TEXT REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_social_media_job ON social_media(appointment_id);
CREATE INDEX idx_social_media_status ON social_media(status, created_at);

CREATE TABLE social_posts (
  id            TEXT PRIMARY KEY,
  media_id      TEXT NOT NULL REFERENCES social_media(id),
  platform      TEXT NOT NULL CHECK (platform IN ('facebook','instagram','tiktok','youtube','gbp')),
  format        TEXT NOT NULL,               -- post | reel | short | video
  clip_start    REAL,                        -- video clips: seconds into the original
  clip_length   REAL,
  aspect        TEXT,                        -- 9:16, 4:5, 1:1, 16:9, 4:3
  file_key      TEXT,                        -- R2 key of the finished file for this post
  file_mime     TEXT,
  caption       TEXT NOT NULL DEFAULT '',
  title         TEXT,                        -- YouTube title
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','posted','failed','cancelled')),
  schedule_at   TEXT,
  ghl_post_id   TEXT,
  error         TEXT,
  approved_by   TEXT REFERENCES users(id),
  approved_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT
);
CREATE INDEX idx_social_posts_media ON social_posts(media_id);
CREATE INDEX idx_social_posts_sched ON social_posts(status, schedule_at);

-- Per job: "Don't post from this job", and the customer's OK to show faces (who recorded it, when).
ALTER TABLE job_records ADD COLUMN social_opt_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_records ADD COLUMN faces_ok_by TEXT;
ALTER TABLE job_records ADD COLUMN faces_ok_at TEXT;
ALTER TABLE job_records ADD COLUMN faces_ok_note TEXT;

-- AI use, so a monthly limit can stop runaway costs.
CREATE TABLE ai_usage (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  month     TEXT NOT NULL,                   -- YYYY-MM (Brisbane)
  purpose   TEXT NOT NULL,                   -- privacy | captions | clips
  model     TEXT NOT NULL,
  ok        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_ai_usage_month ON ai_usage(month);
