-- LOCAL testing only. Never run against the remote database.
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY AUTOINCREMENT,player_id TEXT,name TEXT,track TEXT,time_ms INT,score INT,crashes INT,created_at INT DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS levels(id TEXT PRIMARY KEY,name TEXT,author_name TEXT,author_id TEXT,owner_token_hash TEXT,recipe TEXT,props TEXT,recipe_version INT DEFAULT 1,length_m INT,status TEXT DEFAULT 'pending' CHECK(status IN('pending','published','hidden','removed')),verified INT DEFAULT 0,verified_time_ms INT,parent_id TEXT REFERENCES levels ON DELETE SET NULL,plays INT DEFAULT 0,likes INT DEFAULT 0,created_at INT DEFAULT (unixepoch()),updated_at INT DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS level_likes(level_id TEXT REFERENCES levels ON DELETE CASCADE,player_id TEXT,created_at INT,PRIMARY KEY(level_id,player_id));
CREATE TABLE IF NOT EXISTS level_plays(level_id TEXT REFERENCES levels ON DELETE CASCADE,player_id TEXT,day INT,PRIMARY KEY(level_id,player_id,day));
CREATE TABLE IF NOT EXISTS level_reports(id INTEGER PRIMARY KEY AUTOINCREMENT,level_id TEXT REFERENCES levels ON DELETE CASCADE,reporter_id TEXT,reason TEXT CHECK(reason IN('inappropriate','impossible','broken','copyright','other')),details TEXT,status TEXT DEFAULT 'open' CHECK(status IN('open','actioned','dismissed')),created_at INT);
CREATE TABLE IF NOT EXISTS publish_log(id INTEGER PRIMARY KEY AUTOINCREMENT,player_id TEXT,ip_hash TEXT,created_at INT);
-- Run replay files for the leaderboard.
CREATE TABLE IF NOT EXISTS ghosts(id TEXT PRIMARY KEY,run_id INTEGER NOT NULL,track TEXT NOT NULL,player_id TEXT NOT NULL,bytes BLOB NOT NULL,created_at INT NOT NULL DEFAULT (unixepoch()));
CREATE INDEX IF NOT EXISTS ghosts_run ON ghosts(run_id);
CREATE TABLE IF NOT EXISTS ghost_log(id INTEGER PRIMARY KEY AUTOINCREMENT,player_id TEXT,ip_hash TEXT,created_at INT);
