-- One-time upgrade for the database initially provisioned before the public directory.
ALTER TABLE memories ADD COLUMN attempts_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN wrong_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN sessions_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN score_average INTEGER;
