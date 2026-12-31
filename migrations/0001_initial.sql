-- DropSignal v3 initial Cloudflare D1 schema

CREATE TABLE IF NOT EXISTS artists (
  mbid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  spotify_id TEXT,
  deezer_id TEXT,
  lastfm_scrobbles INTEGER,
  lastfm_user TEXT,
  manual_tracking INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  mb_checked_at TEXT,
  deezer_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_artists_active_mb ON artists(active, mb_checked_at);
CREATE INDEX IF NOT EXISTS idx_artists_active_deezer ON artists(active, deezer_checked_at);
CREATE INDEX IF NOT EXISTS idx_artists_name ON artists(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  artist_ids_json TEXT NOT NULL DEFAULT '[]',
  watched_artist TEXT NOT NULL,
  watched_artist_id TEXT,
  release_date TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'Release',
  secondary_types_json TEXT NOT NULL DEFAULT '[]',
  is_live INTEGER NOT NULL DEFAULT 0,
  is_appearance INTEGER NOT NULL DEFAULT 0,
  appearance_track_count INTEGER,
  cover_url TEXT,
  musicbrainz_url TEXT,
  links_json TEXT NOT NULL DEFAULT '{}',
  tracklist_json TEXT NOT NULL DEFAULT '[]',
  edition_id TEXT,
  source TEXT NOT NULL DEFAULT 'musicbrainz',
  first_seen_at TEXT NOT NULL,
  metadata_checked_at TEXT,
  notified_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_releases_date ON releases(release_date DESC);
CREATE INDEX IF NOT EXISTS idx_releases_watched ON releases(watched_artist_id);

CREATE TABLE IF NOT EXISTS video_sources (
  channel_id TEXT PRIMARY KEY,
  handle TEXT,
  kind TEXT NOT NULL DEFAULT 'artist',
  artist_names_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  discovered INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_video_sources_checked ON video_sources(enabled, last_checked_at);

CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  published_at TEXT NOT NULL,
  thumbnail_url TEXT,
  url TEXT NOT NULL,
  matched_artists_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'auto',
  duration_seconds INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  reason TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_videos_status_pub ON videos(status, published_at DESC);

CREATE TABLE IF NOT EXISTS ratings (
  item_id TEXT PRIMARY KEY,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  rated_at TEXT NOT NULL,
  snapshot_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_ratings_rated_at ON ratings(rated_at DESC);

CREATE TABLE IF NOT EXISTS blacklist (
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, value)
);

CREATE TABLE IF NOT EXISTS aliases (
  source_name TEXT PRIMARY KEY,
  target_name TEXT,
  target_mbid TEXT,
  ignored INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  processed INTEGER NOT NULL DEFAULT 0,
  found INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  detail TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_runs_job ON sync_runs(job, started_at DESC);
