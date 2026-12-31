-- DropSignal v3.1 features: NZ Concerts, Web Push, and Visit Tracking

CREATE TABLE IF NOT EXISTS concerts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  matched_artists_json TEXT NOT NULL DEFAULT '[]',
  lineup_text TEXT,
  venue TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Auckland',
  region TEXT NOT NULL DEFAULT 'North Island',
  event_date TEXT NOT NULL,
  event_time TEXT,
  ticket_url TEXT NOT NULL,
  source TEXT NOT NULL,
  image_url TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_concerts_date ON concerts(hidden, event_date ASC);
CREATE INDEX IF NOT EXISTS idx_concerts_source ON concerts(source);
