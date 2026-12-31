-- DropSignal: concert watchlist flag (tickets bought / planning to attend)
ALTER TABLE concerts ADD COLUMN watchlisted INTEGER NOT NULL DEFAULT 0;
