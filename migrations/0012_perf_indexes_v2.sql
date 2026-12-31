-- DropSignal v3.7: Additional query indexes for sync_runs ordering/pruning and sparse artist aliases
CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_artists_with_aliases ON artists(name) WHERE aliases_json IS NOT NULL AND aliases_json != '[]';
