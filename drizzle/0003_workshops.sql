-- Additive durable Workshop sessions and ordered messages; no existing records or tables replaced.
CREATE TABLE IF NOT EXISTS workbench_workshop_records (
 kind TEXT NOT NULL CHECK(kind IN ('workshopSessions','workshopMessages')),
 id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal>=0), record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
 PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE INDEX IF NOT EXISTS workbench_workshop_project_session ON workbench_workshop_records(json_extract(record,'$.projectId'),json_extract(record,'$.sessionId'));
CREATE VIEW IF NOT EXISTS workbench_snapshot_v7 AS SELECT kind,id,ordinal,record FROM workbench_all_records_v5 UNION ALL SELECT kind,id,ordinal,record FROM workbench_workshop_records;
CREATE VIEW IF NOT EXISTS workbench_all_records_v7 AS SELECT kind,id,ordinal,record FROM workbench_all_records_v6 UNION ALL SELECT kind,id,ordinal,record FROM workbench_workshop_records;
