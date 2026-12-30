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

-- Phase 4 additive private owner-only attachment data; raw chunks never join workspace snapshots.
CREATE TABLE IF NOT EXISTS workbench_attachment_records (
 kind TEXT NOT NULL CHECK(kind IN ('attachmentSets','artifactBindings','visualOptions')),
 id TEXT NOT NULL,ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
 PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE VIEW IF NOT EXISTS workbench_all_records_v4 AS SELECT kind,id,ordinal,record FROM workbench_all_records UNION ALL SELECT kind,id,ordinal,record FROM workbench_attachment_records;
CREATE TABLE IF NOT EXISTS workbench_upload_sets (
 id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL CHECK(json_valid(manifest)), digest TEXT NOT NULL,
 created_at TEXT NOT NULL, abandoned INTEGER NOT NULL DEFAULT 0 CHECK(abandoned IN (0,1))
) STRICT;
CREATE TABLE IF NOT EXISTS workbench_upload_chunks (
 set_id TEXT NOT NULL, file_id TEXT NOT NULL, part INTEGER NOT NULL CHECK(part>=0),
 data TEXT NOT NULL CHECK(length(data)<=65536), PRIMARY KEY(set_id,file_id,part)
) STRICT;
CREATE TABLE IF NOT EXISTS workbench_upload_verified (
 set_id TEXT NOT NULL,file_id TEXT NOT NULL, dimensions TEXT NOT NULL CHECK(json_valid(dimensions)),
 PRIMARY KEY(set_id,file_id)
) STRICT;

-- Phase 5 separate approval/question records. Existing preferences and decision-reader projection are unchanged.
CREATE TABLE IF NOT EXISTS workbench_structured_review_records (
 kind TEXT NOT NULL CHECK(kind IN ('pmReviews','questions')),
 id TEXT NOT NULL,ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
 PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE INDEX IF NOT EXISTS workbench_structured_review_project ON workbench_structured_review_records(kind,json_extract(record,'$.projectId'));
CREATE VIEW IF NOT EXISTS workbench_all_records_v5 AS SELECT kind,id,ordinal,record FROM workbench_all_records_v4 UNION ALL SELECT kind,id,ordinal,record FROM workbench_structured_review_records;

-- Phase 6: immutable guide manifest, catalog, capture and adapter event receipts.
CREATE TABLE IF NOT EXISTS workbench_guide_records (
 kind TEXT NOT NULL CHECK(kind IN ('guideRecords','adapterEvents')),
 id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal>=0), record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
 PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE INDEX IF NOT EXISTS workbench_guide_project ON workbench_guide_records(kind,json_extract(record,'$.projectId'));
CREATE VIEW IF NOT EXISTS workbench_all_records_v6 AS SELECT kind,id,ordinal,record FROM workbench_all_records_v5 UNION ALL SELECT kind,id,ordinal,record FROM workbench_guide_records;
CREATE TABLE IF NOT EXISTS workbench_review_ids (
  scope_key TEXT PRIMARY KEY, display_id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL, record_id TEXT NOT NULL, kind TEXT NOT NULL,
  title TEXT NOT NULL, revision INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS workbench_canary_seed(
 id INTEGER PRIMARY KEY CHECK(id=1), source_commit TEXT NOT NULL, generation TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('seeding','ready')), started_at TEXT NOT NULL
) STRICT;
-- Additive durable Workshop sessions and ordered messages; no existing records or tables replaced.
CREATE TABLE IF NOT EXISTS workbench_workshop_records (
 kind TEXT NOT NULL CHECK(kind IN ('workshopSessions','workshopMessages')),
 id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal>=0), record TEXT NOT NULL CHECK(json_valid(record) AND length(CAST(record AS BLOB))<=65536),
 PRIMARY KEY(kind,id), UNIQUE(kind,ordinal)
) STRICT;
CREATE INDEX IF NOT EXISTS workbench_workshop_project_session ON workbench_workshop_records(json_extract(record,'$.projectId'),json_extract(record,'$.sessionId'));
CREATE VIEW IF NOT EXISTS workbench_snapshot_v7 AS SELECT kind,id,ordinal,record FROM workbench_all_records_v5 UNION ALL SELECT kind,id,ordinal,record FROM workbench_workshop_records;
CREATE VIEW IF NOT EXISTS workbench_all_records_v7 AS SELECT kind,id,ordinal,record FROM workbench_all_records_v6 UNION ALL SELECT kind,id,ordinal,record FROM workbench_workshop_records;
