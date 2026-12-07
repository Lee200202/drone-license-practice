-- One-time migration (applied 2026-12-07) for databases created before passwords.
-- The HSUN key hash is set separately with wrangler and is never committed.
ALTER TABLE memories ADD COLUMN key_hash TEXT;
ALTER TABLE memories ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN fail_started_at INTEGER;
