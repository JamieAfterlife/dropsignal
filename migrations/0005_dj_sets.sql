-- DropSignal v3.4: DJ Full Sets Tracker (separate DJ roster, festival/curator channels, and full sets)

CREATE TABLE IF NOT EXISTS dj_artists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  mbid TEXT,
  youtube_channel_id TEXT,
  youtube_channel_name TEXT,
  default_genres_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_dj_artists_active ON dj_artists(active, last_checked_at);

CREATE TABLE IF NOT EXISTS dj_channels (
  channel_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  handle TEXT,
  kind TEXT NOT NULL DEFAULT 'festival',
  festival_brand TEXT,
  filter_mode TEXT NOT NULL DEFAULT 'tracked_djs',
  allowed_genres_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  is_starter INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_dj_channels_enabled ON dj_channels(enabled, last_checked_at);

CREATE TABLE IF NOT EXISTS dj_sets (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  published_at TEXT NOT NULL,
  thumbnail_url TEXT,
  url TEXT NOT NULL,
  description TEXT,
  duration_seconds INTEGER,
  matched_djs_json TEXT NOT NULL DEFAULT '[]',
  all_artists_json TEXT NOT NULL DEFAULT '[]',
  is_b2b INTEGER NOT NULL DEFAULT 0,
  festival TEXT,
  event_title TEXT,
  stage TEXT,
  genres_json TEXT NOT NULL DEFAULT '[]',
  parent_genres_json TEXT NOT NULL DEFAULT '[]',
  genre_source TEXT NOT NULL DEFAULT 'unknown',
  tags_json TEXT NOT NULL DEFAULT '[]',
  hidden INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_dj_sets_pub ON dj_sets(hidden, published_at DESC);
