-- DropSignal v3.5: Band Full Sets Tracker (pro-shot live concerts for tracked artists from approved channels)

CREATE TABLE IF NOT EXISTS band_channels (
  channel_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  handle TEXT,
  kind TEXT NOT NULL DEFAULT 'festival',
  festival_brand TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_starter INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_band_channels_enabled ON band_channels(enabled, last_checked_at);

CREATE TABLE IF NOT EXISTS band_sets (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  published_at TEXT NOT NULL,
  thumbnail_url TEXT,
  url TEXT NOT NULL,
  description TEXT,
  duration_seconds INTEGER,
  matched_artists_json TEXT NOT NULL DEFAULT '[]',
  festival TEXT,
  genre TEXT,
  is_proshot INTEGER NOT NULL DEFAULT 1,
  source_kind TEXT NOT NULL DEFAULT 'approved_channel',
  hidden INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_band_sets_pub ON band_sets(hidden, published_at DESC);
