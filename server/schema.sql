CREATE TABLE IF NOT EXISTS workbench_state (
  id INTEGER PRIMARY KEY CHECK (id=1),
  revision INTEGER NOT NULL CHECK (revision>=0),
  state TEXT NOT NULL CHECK (json_valid(state))
) STRICT;

-- Schema 2: expand only. workbench_state remains immutable migration backup.
CREATE TABLE IF NOT EXISTS workbench_meta (
  id INTEGER PRIMARY KEY CHECK(id=1),
  schema_version INTEGER NOT NULL CHECK(schema_version=2),
  revision INTEGER NOT NULL CHECK(revision>=0),
  legacy_revision INTEGER,
  has_report_receipts INTEGER NOT NULL CHECK(has_report_receipts IN (0,1))
) STRICT;
CREATE TABLE IF NOT EXISTS workbench_records (
  kind TEXT NOT NULL CHECK(kind IN ('projects','workstreams','reviews','captures','events','reportReceipts','artifacts')),
  id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK(ordinal>=0),
  record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
  PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS workbench_project_identity
 ON workbench_records(json_extract(record,'$.identity.provider'),json_extract(record,'$.identity.externalId'))
 WHERE kind='projects' AND json_extract(record,'$.identity.provider') IS NOT NULL;

-- Additive Phase 3 records; legacy v2 table and backup stay unchanged.
CREATE TABLE IF NOT EXISTS workbench_pipeline_records (
 kind TEXT NOT NULL CHECK(kind IN ('intakes','issues')),
 id TEXT NOT NULL,ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
 PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE INDEX IF NOT EXISTS workbench_pipeline_project ON workbench_pipeline_records(kind,json_extract(record,'$.projectId'));
CREATE UNIQUE INDEX IF NOT EXISTS workbench_external_issue_identity ON workbench_pipeline_records(json_extract(record,'$.external.provider'),CASE WHEN json_extract(record,'$.external.provider')='github' THEN '' ELSE COALESCE(json_extract(record,'$.external.repositoryId'),json_extract(record,'$.target.identity.externalId')) END,json_extract(record,'$.external.externalId')) WHERE kind='issues' AND json_extract(record,'$.external.externalId') IS NOT NULL;
CREATE VIEW IF NOT EXISTS workbench_all_records AS SELECT kind,id,ordinal,record FROM workbench_records UNION ALL SELECT kind,id,ordinal,record FROM workbench_pipeline_records;
