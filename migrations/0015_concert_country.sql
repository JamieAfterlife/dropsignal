-- DropSignal: scope concerts by country (NZ vs AU)
ALTER TABLE concerts ADD COLUMN country TEXT NOT NULL DEFAULT 'NZ';
CREATE INDEX IF NOT EXISTS idx_concerts_country_date ON concerts (country, hidden, event_date);
