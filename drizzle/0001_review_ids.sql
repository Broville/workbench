CREATE TABLE IF NOT EXISTS workbench_review_ids (
  scope_key TEXT PRIMARY KEY, display_id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL, record_id TEXT NOT NULL, kind TEXT NOT NULL,
  title TEXT NOT NULL, revision INTEGER NOT NULL
) STRICT;
