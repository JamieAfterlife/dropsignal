-- DropSignal: protect manually edited / added concerts from scraper overwrites
ALTER TABLE concerts ADD COLUMN locked_fields_json TEXT NOT NULL DEFAULT '[]';
