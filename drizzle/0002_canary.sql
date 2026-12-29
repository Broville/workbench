CREATE TABLE IF NOT EXISTS workbench_canary_seed(
 id INTEGER PRIMARY KEY CHECK(id=1), source_commit TEXT NOT NULL, generation TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('seeding','ready')), started_at TEXT NOT NULL
) STRICT;
