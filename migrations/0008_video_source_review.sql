ALTER TABLE video_sources ADD COLUMN status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE video_sources ADD COLUMN channel_name TEXT;
ALTER TABLE video_sources ADD COLUMN preview_json TEXT NOT NULL DEFAULT '[]';
UPDATE video_sources SET status = 'rejected' WHERE enabled = 0;
