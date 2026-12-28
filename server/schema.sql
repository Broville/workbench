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
