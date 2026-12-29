CREATE TABLE IF NOT EXISTS workbench_site_owner (id INTEGER PRIMARY KEY CHECK(id=1), principal TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS workbench_site_agent_grants (project_id TEXT PRIMARY KEY, identity_key TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1))) STRICT;
