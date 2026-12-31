-- DropSignal v3.3: Dedicated Saved / Want-to-Listen list for Discovery Queue

CREATE TABLE IF NOT EXISTS discover_saved (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  release_date TEXT,
  type TEXT NOT NULL DEFAULT 'Album',
  cover_url TEXT,
  deezer_url TEXT,
  spotify_url TEXT,
  youtube_music_url TEXT,
  genre TEXT,
  reason TEXT,
  saved_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_discover_saved_at ON discover_saved(saved_at DESC);
