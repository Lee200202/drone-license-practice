CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  handle_key TEXT NOT NULL UNIQUE,
  data_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  awaiting_import INTEGER NOT NULL DEFAULT 0,
  attempts_total INTEGER NOT NULL DEFAULT 0,
  wrong_total INTEGER NOT NULL DEFAULT 0,
  sessions_total INTEGER NOT NULL DEFAULT 0,
  score_average INTEGER,
  key_hash TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0,
  fail_started_at INTEGER
);
CREATE TABLE IF NOT EXISTS memory_versions (
  memory_id TEXT NOT NULL REFERENCES memories(id),
  version INTEGER NOT NULL,
  mutation_id TEXT NOT NULL UNIQUE,
  patch_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(memory_id,version)
);
CREATE INDEX IF NOT EXISTS idx_memories_handle ON memories(handle_key,id);
CREATE TRIGGER IF NOT EXISTS forbid_memory_delete BEFORE DELETE ON memories BEGIN SELECT RAISE(ABORT,'Memory deletion is not allowed'); END;
CREATE TRIGGER IF NOT EXISTS forbid_version_delete BEFORE DELETE ON memory_versions BEGIN SELECT RAISE(ABORT,'Version deletion is not allowed'); END;
CREATE TRIGGER IF NOT EXISTS forbid_version_update BEFORE UPDATE ON memory_versions BEGIN SELECT RAISE(ABORT,'Versions are immutable'); END;
INSERT OR IGNORE INTO memories(id,handle,handle_key,data_json,version,created_at,updated_at,awaiting_import)
VALUES('hsun-shared-memory','HSUN','hsun','{"stats":{},"history":[],"session":null,"onboarded":true,"attemptEvents":{},"sessionArchive":{}}',1,1796428800000,1796428800000,1);
INSERT OR IGNORE INTO memory_versions(memory_id,version,mutation_id,patch_json,created_at)
SELECT id,1,'initial-hsun',data_json,created_at FROM memories WHERE id='hsun-shared-memory';
