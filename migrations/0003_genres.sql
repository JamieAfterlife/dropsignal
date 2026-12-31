-- DropSignal v3.2: Genre classification for Releases, Artists, and Concerts

ALTER TABLE artists ADD COLUMN genre TEXT;
ALTER TABLE releases ADD COLUMN genre TEXT;
ALTER TABLE concerts ADD COLUMN genre TEXT;
