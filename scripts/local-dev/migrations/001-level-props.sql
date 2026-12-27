-- Add sidebar models to community levels (run once on an existing database).
ALTER TABLE levels ADD COLUMN props TEXT;
