-- Run replay files for the leaderboard (run once on an existing database).
CREATE TABLE IF NOT EXISTS ghosts(id TEXT PRIMARY KEY,run_id INTEGER NOT NULL,track TEXT NOT NULL,player_id TEXT NOT NULL,bytes BLOB NOT NULL,created_at INT NOT NULL DEFAULT (unixepoch()));
CREATE INDEX IF NOT EXISTS ghosts_run ON ghosts(run_id);
CREATE TABLE IF NOT EXISTS ghost_log(id INTEGER PRIMARY KEY AUTOINCREMENT,player_id TEXT,ip_hash TEXT,created_at INT);
