-- DropSignal Phase 2: Multi-User Schema Migration
-- Keeps shared catalogs deduplicated (artists, releases, video_sources, videos, concerts,
-- dj_artists, dj_channels, dj_sets, band_channels, band_sets, aliases, sync_runs)
-- and scopes user-owned data, settings, RSS tokens, concert overrides, and push subscriptions by user_id.

-- 1. Users table
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed initial admin user 'Afterlife' only if existing single-user data is present
-- so a brand-new empty DB still triggers first-run setup.
INSERT OR IGNORE INTO users (id, username, display_name, password_hash, role)
SELECT
  'admin',
  'Afterlife',
  'Afterlife',
  COALESCE((SELECT value FROM settings WHERE key = 'app_password_hash'), ''),
  'admin'
WHERE EXISTS (SELECT 1 FROM settings WHERE key = 'app_password_hash')
   OR EXISTS (SELECT 1 FROM artists)
   OR EXISTS (SELECT 1 FROM ratings)
   OR EXISTS (SELECT 1 FROM dj_artists);

-- Default global registration mode to invite-only
INSERT OR IGNORE INTO settings (key, value) VALUES ('registration_mode', 'invite');

-- 2. Invite codes table
CREATE TABLE IF NOT EXISTS invite_codes (
  code TEXT PRIMARY KEY,
  created_by TEXT NOT NULL,
  note TEXT,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_invite_codes_created ON invite_codes(created_at DESC);

-- 3. Per-user settings table
CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_settings_rss_token
  ON user_settings(value) WHERE key = 'rss_token' AND value != '';

-- Migrate per-user keys from global settings to 'admin'
INSERT OR IGNORE INTO user_settings (user_id, key, value)
SELECT 'admin', key, value
FROM settings
WHERE EXISTS (SELECT 1 FROM users WHERE id = 'admin')
  AND key IN (
    'feed_title',
    'timezone',
    'date_format',
    'preferred_streaming_service',
    'prefer_art_mode',
    'concert_city',
    'concert_region',
    'concert_country',
    'listenbrainz_username',
    'min_listenbrainz_listens',
    'lastfm_username',
    'min_lastfm_scrobbles',
    'lookback_days',
    'future_days',
    'exclude_various_artists',
    'include_appearances',
    'dj_sets_youtube_search_fallback',
    'dj_sets_min_duration_min',
    'rss_token',
    'last_seen_at',
    'latest_push_summary'
  );

-- Remove migrated per-user keys (and legacy app_password_hash) from global settings
DELETE FROM settings
WHERE EXISTS (SELECT 1 FROM users WHERE id = 'admin')
  AND key IN (
    'app_password_hash',
    'feed_title',
    'timezone',
    'date_format',
    'preferred_streaming_service',
    'prefer_art_mode',
    'concert_city',
    'concert_region',
    'concert_country',
    'listenbrainz_username',
    'min_listenbrainz_listens',
    'lastfm_username',
    'min_lastfm_scrobbles',
    'lookback_days',
    'future_days',
    'exclude_various_artists',
    'include_appearances',
    'dj_sets_youtube_search_fallback',
    'dj_sets_min_duration_min',
    'rss_token',
    'last_seen_at',
    'latest_push_summary'
  );

-- 4. Per-user artist tracking (shared artists MBID catalog stays deduplicated)
CREATE TABLE IF NOT EXISTS user_artists (
  user_id TEXT NOT NULL,
  artist_mbid TEXT NOT NULL,
  manual_tracking INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  lastfm_scrobbles INTEGER,
  lastfm_user TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, artist_mbid)
);

CREATE INDEX IF NOT EXISTS idx_user_artists_user_active ON user_artists(user_id, active);
CREATE INDEX IF NOT EXISTS idx_user_artists_mbid_active ON user_artists(artist_mbid, active);

INSERT OR IGNORE INTO user_artists (user_id, artist_mbid, manual_tracking, active, lastfm_scrobbles, lastfm_user, created_at)
SELECT 'admin', mbid, manual_tracking, active, lastfm_scrobbles, lastfm_user, created_at
FROM artists
WHERE EXISTS (SELECT 1 FROM users WHERE id = 'admin');

-- 5. Release-to-artist join table (prevents cross-user LIMIT truncation & preserves collabs)
CREATE TABLE IF NOT EXISTS release_artists (
  release_id TEXT NOT NULL,
  artist_mbid TEXT NOT NULL,
  PRIMARY KEY (release_id, artist_mbid)
);

CREATE INDEX IF NOT EXISTS idx_release_artists_mbid ON release_artists(artist_mbid, release_id);
CREATE INDEX IF NOT EXISTS idx_releases_date_watched ON releases(release_date DESC, watched_artist_id);

INSERT OR IGNORE INTO release_artists (release_id, artist_mbid)
SELECT id, watched_artist_id
FROM releases
WHERE watched_artist_id IS NOT NULL AND watched_artist_id != '';

INSERT OR IGNORE INTO release_artists (release_id, artist_mbid)
SELECT r.id, je.value
FROM releases r, json_each(r.artist_ids_json) je
WHERE json_valid(r.artist_ids_json)
  AND je.value IS NOT NULL
  AND typeof(je.value) = 'text'
  AND je.value != '';

-- 6. Per-user DJ tracking (shared dj_artists catalog stays deduplicated)
CREATE TABLE IF NOT EXISTS user_dj_artists (
  user_id TEXT NOT NULL,
  dj_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, dj_id)
);

CREATE INDEX IF NOT EXISTS idx_user_dj_artists_user_active ON user_dj_artists(user_id, active);
CREATE INDEX IF NOT EXISTS idx_user_dj_artists_dj_active ON user_dj_artists(dj_id, active);

INSERT OR IGNORE INTO user_dj_artists (user_id, dj_id, active, created_at)
SELECT 'admin', id, active, created_at
FROM dj_artists
WHERE EXISTS (SELECT 1 FROM users WHERE id = 'admin');

-- 7. Per-user concert overrides (locked-in design)
CREATE TABLE IF NOT EXISTS user_concert_overrides (
  user_id TEXT NOT NULL,
  concert_id TEXT NOT NULL,
  custom_image_url TEXT,
  watchlisted INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, concert_id)
);

CREATE INDEX IF NOT EXISTS idx_user_concert_overrides_user
  ON user_concert_overrides(user_id, hidden, watchlisted);

INSERT OR IGNORE INTO user_concert_overrides (user_id, concert_id, watchlisted, hidden)
SELECT 'admin', id, 1, 0
FROM concerts
WHERE watchlisted = 1
  AND EXISTS (SELECT 1 FROM users WHERE id = 'admin');

-- 8. Rebuild per-user tables with composite PKs

-- 8a. ratings: (user_id, item_id)
CREATE TABLE ratings_new (
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  rated_at TEXT NOT NULL,
  snapshot_json TEXT,
  PRIMARY KEY (user_id, item_id)
);

INSERT OR IGNORE INTO ratings_new (user_id, item_id, rating, rated_at, snapshot_json)
SELECT 'admin', item_id, rating, rated_at, snapshot_json
FROM ratings;

DROP TABLE ratings;
ALTER TABLE ratings_new RENAME TO ratings;
CREATE INDEX IF NOT EXISTS idx_ratings_user_rated_at ON ratings(user_id, rated_at DESC);

-- 8b. blacklist: (user_id, kind, value)
CREATE TABLE blacklist_new (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, kind, value)
);

INSERT OR IGNORE INTO blacklist_new (user_id, kind, value, created_at)
SELECT 'admin', kind, value, created_at
FROM blacklist;

-- Mirror global video review decisions under '__global__' so cron YouTube sync preserves them
INSERT OR IGNORE INTO blacklist_new (user_id, kind, value, created_at)
SELECT '__global__', kind, value, created_at
FROM blacklist
WHERE kind IN ('video_approved', 'video_rejected');

DROP TABLE blacklist;
ALTER TABLE blacklist_new RENAME TO blacklist;
CREATE INDEX IF NOT EXISTS idx_blacklist_user_kind_val ON blacklist(user_id, kind, value);

-- 8c. discover_saved: (user_id, id)
CREATE TABLE discover_saved_new (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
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
  saved_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, id)
);

INSERT OR IGNORE INTO discover_saved_new (
  user_id, id, title, artist, release_date, type, cover_url,
  deezer_url, spotify_url, youtube_music_url, genre, reason, saved_at
)
SELECT
  'admin', id, title, artist, release_date, type, cover_url,
  deezer_url, spotify_url, youtube_music_url, genre, reason, saved_at
FROM discover_saved;

DROP TABLE discover_saved;
ALTER TABLE discover_saved_new RENAME TO discover_saved;
CREATE INDEX IF NOT EXISTS idx_discover_saved_user_at ON discover_saved(user_id, saved_at DESC);

-- 8d. push_subscriptions: add user_id
CREATE TABLE push_subscriptions_new (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO push_subscriptions_new (endpoint, user_id, p256dh, auth, created_at)
SELECT endpoint, 'admin', p256dh, auth, created_at
FROM push_subscriptions;

DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
