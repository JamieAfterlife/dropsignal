-- DropSignal v3.6: Performance indexes to minimize D1 row reads on free tier

CREATE INDEX IF NOT EXISTS idx_videos_status_pub ON videos(status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos(channel_id);
CREATE INDEX IF NOT EXISTS idx_video_sources_status ON video_sources(status, enabled, last_checked_at);
CREATE INDEX IF NOT EXISTS idx_video_sources_enabled_kind ON video_sources(enabled, kind, last_checked_at);
CREATE INDEX IF NOT EXISTS idx_band_sets_channel ON band_sets(channel_id);
CREATE INDEX IF NOT EXISTS idx_dj_sets_channel ON dj_sets(channel_id);
CREATE INDEX IF NOT EXISTS idx_blacklist_kind_val ON blacklist(kind, value);
CREATE INDEX IF NOT EXISTS idx_artists_active_yt ON artists(active, yt_checked_at);
CREATE INDEX IF NOT EXISTS idx_sync_runs_job_started ON sync_runs(job, started_at DESC);
