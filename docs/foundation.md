# Persistence, Backup And Rollback

This document explains compatibility and recovery of the structured persistence foundation. Current private uploads, pipeline records and Guide evidence extend the same store; see [Using Workbench](usage.md). Workbench remains one owner per instance, with separate least-privilege reporters and read-only decision readers and no direct execution authority. It retains Command Deck, Projects, Review Studio, Activity, Capture, native/web clients, choice and grade behavior.

## Storage and compatibility

Both adapters use `SqlStore` (`server/store.mjs`). Local uses Node 22.16+ built-in SQLite; hosted uses existing D1. Node includes SQLite; the app installs its pinned dependencies for private image validation. The v2 schema separates metadata/revision from typed record rows (projects, workstreams, reviews, captures, events, report receipts and private artifact metadata). Rows are uniquely identified by kind and stable ID, preserve original array ordering by ordinal, have a 65,536-byte hard limit and are written transactionally. Original event and report receipt fields are unchanged.

- Owner v1 `GET /api/state` and `POST /api/actions` still use schemaVersion 1 and their existing behavior, with additive status observation fields. Snapshot limit is 7 MiB (below existing native response cap); a v1 action that would exceed the response bound is rejected before mutation. Older clients remain usable in that limit.
- Owner `GET /api/v2/records?kind=events&limit=50` exposes bounded pages of projects, workstreams, reviews, captures, events and artifact metadata. Limits 1–100. Continue using `after` and `revision` from `nextCursor`. A changed revision returns 409 and requires restart. Report-receipt internals are not exposed by this paging route.
- Owner `POST /api/v2/actions` accepts the unchanged action shape and revision, with only a compact version/revision response. It reads only the records relevant to the action, not the full ledger. The documented compatibility transport is shared by workflow actions. Existing clients still use the v1 snapshot; paginated records remain an integration route.
- Scoped reports read their assigned Project/workstream and exact dedup receipt only; record append/update plus receipt and revision share one guarded transaction. Migrated decision feed reads only its permitted bounded review slice, never writes. Old state remains readable by the existing decision feed before migration without triggering a write.

Metadata records and whole-page responses are bounded; the ledger no longer has the previous aggregate 900 KB cap. The decision query orders by recorded time and stable review ID. Long-running scale beyond fixture results, production D1 performance and cross-host failover are not claimed.

## Forward migration, backup and rollback

Never run old and new writers against one instance. Stop old writers, confirm a recoverable backup, and apply the additive schema without deleting anything.

- **Local:** keep your private legacy state JSON untouched. With `--data /absolute/private/state.json`, the new service uses sibling `state.json.sqlite`. The JSON is the frozen v1 source; restart refuses a changed/missing legacy backup. Initial startup creates it only for a genuinely new instance. SQLite WAL commits are managed by SQLite; do not copy a live DB file alone.
- **Hosted:** apply the full additive `server/schema.sql` using the existing private database configuration after a backup. Do not run old deployed writers during migration. The retained `workbench_state` row is never overwritten by v2. The first authorized writer/owner read migrates all records through one transactional batch, then verifies the metadata revision. A changed legacy revision blocks continued data-store use. A decision reader remains read-only before and after migration.
- Validate unique stable identities, schema, revision and bounded record sizes before migrating. Unknown legacy top-level fields, mismatched revision or invalid record identity stop migration instead of dropping data. A failed batch leaves no partial rows or completion marker. Repeated migration after success reads the same revision without adding events.
- Back up the local SQLite database using SQLite's online backup API (not an unsafe live file copy), and keep the v1 file; on hosted use the operator's existing authorized D1 backup/export and recovery procedures. Restore into a **separate** private instance, verify revision plus the entire record ledger and original frozen source, then choose a cutover explicitly. No production backup/import was exercised.
- Rollback cannot simply run the old writer against the stale v1 source. The private `rollbackSnapshot()` store method only exports a current compatible v1 snapshot when no v2-only artifact metadata exists and the snapshot is within bounds. It never mutates or drops the v2 source. Preserve the entire v2 backup, write a separately authorized output destination, then verify the new v1 instance before any traffic switch. Otherwise retain v2 and restore/recover it, rather than claiming lossless downgrade.

The deterministic foundation test injects a failure mid-migration, verifies no partial records, retries concurrently, compares all original values including decisions/grades/receipts, reimports a compatible rollback snapshot, and verifies a real SQLite backup in a new database after further writes. No actual user data is involved.

## Status and provenance

A workstream status remains a report, not a heartbeat/lease or independent test proof. Server projects a single `observation` with effectiveStatus, observedAt, expiresAt, source, reporter identity and independentVerification=false. Running reports expire after 24 hours (at the boundary, not an automatic stop). Invalid/future-unverified timestamps become stale. Browser and native use the server status and expiry, conservatively showing running as stale when the server observation is absent. They never invent a heartbeat. Owner updates identify owner provenance while retaining the assigned reporter identity; original events remain intact. No new task runner exists.

## Private artifact interface

`core/artifacts.mjs` defines bounded immutable identity, fixed instance-owner namespace, allowed MIME, size and lowercase SHA-256. Metadata accepts no public URL or path. Byte validation verifies the exact size and SHA-256. The original metadata interface does not establish file existence. The current owner-private attachment service uses `server/attachments.mjs` with validated bytes, bounded uploads and exact manifests; see [private files and storage](usage.md#private-files-and-storage). Back up the complete structured database, including upload/attachment tables, not only artifact metadata. This single-owner namespace is not a multi-tenant access-control system.

## Authentication and media

Hosted owner, report writer and decision reader continue to use independently verified signed assertions. Expected audience must be the sole audience. Invalid and duplicated machine grant IDs, overlapping service credentials/audiences and wrong routes fail closed. The owner API remains separate. Machine-only routes reject browser Origin and use existing scoped contracts. Existing local loopback protects Host/Origin and exposes only owner routes; local service credentials and remote access are intentionally unsupported, not emulated authentication. Shared reducers, transactional behavior, paging and owner API are exercised in both local and hosted-shaped SQLite fixtures. The separate ChatGPT Site adapter uses a deployed D1 binding and authenticated Site principal; follow [Site qualification](sites-hosting.md). These tests do not qualify a new operator’s separate Cloudflare Access deployment.

Same-origin media may render inline. Browser external HTTPS previews now require a deliberate link; no automatic external tracking pixel request. Native external previews retain explicit opt-in, ephemeral cookie-free session, same-origin-only credentials and no redirects. No confidential URLs or secrets in fixtures.

## Verification

- `npm test` includes original tests and synthetic structured migration, interrupted batch, replay, backup/restore, size and paging, artifact metadata, JWT role isolation and stale observations.
- `node scripts/qa-browser.mjs` with a previously installed Playwright runtime (optionally PLAYWRIGHT_MODULE) and CHROMIUM_PATH for Chromium. Launches disposable fictional legacy JSON instances, migrates during actual local service start, exercises desktop/tablet/phone Command Deck, Projects, Review choice/grade, Capture and Activity, rejects automatic external media requests. No cloud login or live deployment. Screenshot output stays ignored under .tmp or a supplied WORKBENCH_PROOF_DIR.
- Existing macOS CI builds the real SwiftUI client, runs its original core/auth tests plus shared expiry/provenance tests, and exercises native hidden smoke and API integration against a disposable demo service. Synthetic proof views are not physical-device or live-user acceptance.

The hosted transaction contract follows [Cloudflare D1 batch documentation](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch); backup and export operators should use [D1's official recovery guidance](https://developers.cloudflare.com/d1/reference/time-travel/). These references describe the provider, not evidence of a live deployment.

For v0.6, apply the additive provider identity index and retain the same v2 backup. Downgrade of registered or retained-worker lifecycle state is refused because a prior writer cannot enforce those semantics. See [the Project Registry and Worker Lifecycle contract](lifecycle.md).
