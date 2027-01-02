# Workbench REST API v1

The self-hosted Workbench owner can enable a separate, versioned machine API. The REST API never turns a personal API key or service account into a human owner or existing scoped agent.

## Enable It On Your Own Installation

- **Local sign-in (loopback):** optionally set `WORKBENCH_LOCAL_AUTH=1`, `WORKBENCH_LOCAL_OWNER_SECRET_FILE=/your/private/owner-password-file` and `REST_API_ENABLED=1` before launching the existing Node server. The local server still binds only 127.0.0.1; never expose its plaintext HTTP port to other machines. Set a strong new 24+ character owner password through the local protected file. The local login page issues an HttpOnly, Secure, SameSite=Lax 24-hour cookie; sessions are memory-only, and restart signs out. Existing default loopback mode remains unchanged when disabled. Native clients can retain their existing connection modes.
- **Cloudflare Access:** the existing verified owner email, host, issuer, and owner audience remain the human provider. Only after configuring a private deployment set `REST_API_ENABLED=1`. Configure your own edge routing so only machine resource routes `/api/v1/projects...` can reach the Workbench bearer verifier; never relax the existing human or scoped agent paths. A Cloudflare service-token/JWT is not a Workbench API key. Cloudflare is optional, never a hosting prerequisite.
- **Private standalone TLS installations:** the host supplies its already verified local human principal and existing secure local sign-in to the shared REST route handlers. All machine traffic must use HTTPS. The owner and agent credentials, existing scope and session policies stay separate. Do not activate a second writer or new public route by enabling this feature.
- **Managed Site:** ordinary Sites remain unchanged and raw REST machine access is not exposed. An exact disposable owner-only Staging/Canary may opt in to a synthetic management preview, with machine use explicitly disabled. Use the existing scoped agent integration for real work there.
- The feature is default-off. `REST_MACHINE_ENABLED=0` keeps management available but denies machine use, for safe recovery or temporary suspension. Existing report, decision reader, native bearer and owner endpoints are independent.

Open **Settings → API Access**. New credentials choose exactly one instance-wide preset:

- **Read Only**: view projects, current workflow, reviews, notes, attachments and activity. Cannot mutate the workspace.
- **Full Agent Access**: perform existing guarded agent workflow actions against the current project and source, including draft proposals, provider receipts, worker lifecycle, PM Showcase, verified release/closure, and evidence. Cannot approve Issue Drafts or PM Testing, or administer owner access.

A Personal API Key acts on behalf of the owner with distinct machine provenance and must expire within one year. A named Service Account acts as itself and can explicitly choose **No Expiration**, or an expiry. Legacy credentials preserve their original project selection, scopes, source binding, identity and expiration; rotation does not upgrade them. To move to a new preset, issue a new credential and revoke the legacy one deliberately.

The raw key is shown once, on issuance or rotation. Save it in your own password manager; never put it in URLs, logs, preferences, source control, exports or ordinary workspace data. Only SHA-256 digests of randomly generated 256-bit secret material and bounded metadata remain. Rotate invalidates the previous secret atomically, revoke disables the credential; both require the exact current version. A lost issuance response is not recoverable; inspect the list and rotate the exact credential instead. 200 retained credential records per owner is a bounded safety limit; no silent deletion.

## Requests

See the complete [OpenAPI 3.1 reference](openapi.json). The following are examples with fictional placeholders; substitute your authorized host and an exact scoped key supplied securely by your own runtime.

```sh
# Read only one page. Never put real tokens in a command history; use an
# existing secret injector or environment variable provided securely.
curl -fsS -H "Authorization: Bearer $WORKBENCH_API_KEY" "$WORKBENCH_ORIGIN/api/v1/projects?limit=20"
# Create one note; use the latest returned revision and a stable idempotency key.
curl -fsS -X POST -H "Authorization: Bearer $WORKBENCH_API_KEY" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: integration-note-0001' \
  -H 'If-Match: "12"' --data '{"text":"Fictional integration note","scope":{"kind":"issue","issueId":"ISSUE_ID","externalId":"123456"}}' \
  "$WORKBENCH_ORIGIN/api/v1/projects/PROJECT_ID/notes"
```

Machine requests use only the Authorization header. No browser cookie, cross-origin or owner session credential. List endpoints return `{revision,items,nextCursor}`; limit 1–100; opaque cursor tied to credential, resource and revision. Continue with the cursor on that exact resource; changed revision returns 409 and requires restarting pagination. Writes use a stable `Idempotency-Key`. Note creation requires exact quoted current workspace revision in `If-Match`; repeat the same body/key for a genuine replay, changed key/body or stale revision conflicts. Full Agent Access supports typed workflow reports through the dedicated endpoint; legacy scoped event reporting retains its previous limits. Reports reuse exact reportId and native report semantics, not arbitrary owner actions.

| Scope | Resource | Operations |
|---|---|---|
| projects:read | /projects, /projects/{id} | GET |
| issues:read | /projects/{id}/issues | GET |
| queues:read | /projects/{id}/queues | GET selected/automation summary |
| workstreams:read | /projects/{id}/workstreams | GET |
| reviews:read | /projects/{id}/reviews | GET scoped ordinary/PM/question summaries |
| notes:read, notes:write | /projects/{id}/notes | Exact issue/batch scoped GET, Full Agent Access POST under current worker |
| attachments:read | /projects/{id}/attachments, /projects/{id}/attachments/files/{fileId} | GET metadata or verified byte download |
| attachments:write | /projects/{id}/attachments/{prepare,chunk,finish,seal} | POST scoped staging for an own note |
| activity:read | /projects/{id}/activity | GET attributed summaries, not internal archive blobs |
| settings:read | /projects/{id}/settings | GET nonsecret automation/CI settings |
| reports:write | /projects/{id}/reports | POST attributed event only |
| Read Only, Full Agent Access | /projects/{id}/workflow | GET full exact scoped workflow projection (compatibility/history) |
| Read Only, Full Agent Access | /projects/{id}/workflow/active | GET version 1 bounded current workflow context |
| Read Only, Full Agent Access | /projects/{id}/workflow/changes?cursor=… | GET version 1 unchanged or explicit refresh |
| Read Only, Full Agent Access | /projects/{id}/workflow/records/{kind}/{recordId} | GET exact allowlisted project-scoped record; optional revision and sha256 |
| Full Agent Access | /projects/{id}/workflow/intakes | POST intake request with Idempotency-Key and If-Match on new request |
| Full Agent Access | /projects/{id}/workflow/reports | POST existing typed native agent report |
| Full Agent Access | /projects/{id}/attachments/sets/{setId}, /attachments/abandon | GET own staged set; POST abandon own unbound set |

### Exact agent notes

Full Agent Access may create a note only for the actual current authenticated worker's selected, verified open GitHub issue or exact active batch. A note body uses `scope: {kind:"issue",issueId,externalId}` or `scope: {kind:"batch",batchId,members:[{issueId,externalId}]}` (ordered exact member identities). Missing, stale, unrelated, cross-project or unverified bindings fail closed. A normal issue read uses `?issueId=ISSUE_ID&externalId=PROVIDER_ID`; a batch uses `?batchId=BATCH_ID&members=ENCODED_JSON_ARRAY`. A distinct authorized historical audit may add `history=1` for archived notes of that exact scope. General project note listing, owner Capture/Notes lifecycle actions and legacy project-only `capture_note` are retired. Verified provider completion archives matching issue notes once and batch notes only when all exact members are verified closed; legacy unbound notes are archived without guessing associations or deleting evidence. Routine owner state and agent context do not hydrate archived note bytes. Use the current revision and replay the same exact body/key.

The scoped attachment protocol reuses exact existing manifest/hash validation and byte limits. Prepare with `{noteKey,noteScope,files:[{name,mime,size,sha256}]}` where noteScope matches the exact active note scope, where noteKey is the later note Idempotency-Key. Upload the exact indexed chunks with `{setId,fileId,index,base64}` (46,080 raw bytes per full chunk); finish each file with `{setId,fileId}`; seal the manifest using `{setId,digest}`. Link sealed artifact IDs in the own note creation request. Each machine owns only its own exact staging records and same-project sealed files; no cross-account staging mutations. Download always returns a safe attachment, never executes document content. Full Agent Access can additionally prepare evidence with {key,scope:{projectId,kind,sourceId},files}, or use intakeKey for an intake source. It can inspect and abandon only its own staged, unbound sets. Sealed evidence remains subject to current exact source and binding guards.

## Bounded Workflow

Read the current workflow before acting. Prefer the versioned active context below for routine machine reads; the full /workflow endpoint remains unchanged. Submit a stable intake request, then existing typed report envelopes with the exact current project, issue, draft/candidate revision, generation/sequence, report ID and evidence. A provider receipt is not a provider write; use an existing separately authorized provider transport. Repository coordination and release fences, fresh qualification, both human gates, verified Production, closure and cleanup still enforce the normal workflow. Neither preset may forge PM approval, source receipts, credential administration, or an owner action. Legacy grants cannot use the new workflow routes.

### Compact Agent Context Version 1

Start with `GET /api/v1/projects/{id}/workflow/active`. The response is `{version:1, revision, context, cursor}`. It contains the exact current project/source, active root and batch identities, queue and dependency observations, worker/checkpoint/lease/fence, current phase, status, next-action conditions, selected issue scope, PM decision and required checks, current release/rollback/Guide and focused test evidence. The phase and status are descriptive; `executionPermit:false` is explicit. A fresh provider observation and the existing approval, worker, source and release guards are still required for every action. Neither a read nor a cursor grants authority.

The routine response excludes closed project history except a retained selected/terminal cleanup reference. It does not hydrate archived delivery plans. If a bounded result is incomplete (including a missing selected member), `context.complete:false` and `refreshReason` explicitly require exact records or the full compatible reader before acting. The active response is limited to 230,788 UTF-8 bytes. Up to 64 relevant rows per kind are considered, with the selected and queued issue rows prioritized; this is not a destructive history limit.

Use `GET /workflow/changes?cursor=...` with the cursor from the last complete active read. An unchanged response contains only version, current workspace revision, `unchanged:true` and the renewed cursor. The cursor is bound to the exact credential, version and registered project source. An unrelated workspace revision can advance without retransmitting unchanged context. A real active change, including a lease expiry without a database write, returns `unchanged:false, refreshRequired:true` and no advanceable cursor; read active again (explicit replacement, including removals). A malformed or foreign cursor is rejected. A mid-read revision race returns 409.

The `context.records` entries identify exact original readable records by kind, ID and SHA-256 of the UTF-8 bytes of `JSON.stringify(record)` (the exact JSON value serialization, not a hash of a pretty-printed response). The response revision pins these references. A byte-identical duplicate approved body, search evidence or release plan is carried once and its other location has a field reference with an exact digest. Distinct approval/receipt/observation metadata is never combined. A reference is not a second authority and an unresolved reference stops the action until it is retrieved and checked.

Retrieve an exact original record with `GET /workflow/records/{kind}/{recordId}?revision=REVISION&sha256=DIGEST`. Both query parameters are optional for independent current lookup; supplying either makes its mismatch a 409 refresh condition. Results carry `{version:1,revision,kind,id,sha256,record}`; the same-project allowlist is `projects` (existing full-workflow project fields), `issues`, `intakes`, `workstreams`, `pmReviews`, `questions`, and `deliveryEvents` (only exact issue-linked delivery practice, Guide, worker lifecycle, or premerge release archive events). An original record is bounded to 65,536 stored UTF-8 bytes; other/internal kinds, foreign records, purged drafts and orphan removals are unavailable. Immutable archival digests are preserved as recorded. Mutable records are exact snapshots at their returned revision, not newly immutable decisions. Ordinary Activity remains projected summaries; the issue-linked delivery evidence exception is explicit and does not expose arbitrary audit or credential records.

Example representative synthetic fixture (same stored state, UTF-8 byte measurement, not billed tokens): full workflow 2,280,751 bytes; active 10,499 bytes; unchanged poll 216 bytes. The full legacy workflow and scoped original record paths remain independently available; no owner UI, mutation endpoint, queue policy or human gate changed.

## Human-Only Permission Matrix

| Operation | REST machine keys | Human or existing scoped agent |
|---|---|---|
| Manage keys/service accounts | Denied | Authenticated owner API Access |
| Approve/reject draft, PM, preference | Denied | Exact authenticated human action |
| Queue changes, project configuration, owner scope/access grants | Only existing permitted typed agent queue reports with normal guards; otherwise denied | Exact human/explicit existing scoped report only |
| Provider issue creation/closure receipts, merge/release evidence, worker lifecycle | Full Agent Access only, using exact existing typed reports and coordination/approval/source guards; no provider credentials or owner authority | Existing exact scoped agent policy and applicable human gates |
| Note editing/archiving/deletion, arbitrary mutation, destructive attachment actions, generic state/DB dumps | Denied | Existing authorized human workflow |
| Workshop/provider credentials, raw token digest or existing agent credentials | Denied | No REST exposure |

Errors are consistent JSON: 400 invalid request, 401 absent/expired/revoked/forged bearer, 403 scope or human-only denial, 404 unknown/disabled route, 409 exact revision/idempotency conflict, 413 bounded payload, 415 unsupported content type, 428 missing required revision, 429 durable fixed-window rate limit (120 requests per minute per credential; Retry-After), 503 integrity/availability failure. Server-side audit records credential/actor, operation, outcome and timestamp without raw credentials or request text. REST state commits recheck credential digest/version/expiry, current project identity and workspace revision atomically so concurrent revocation or source changes cannot authorize a stale mutation.

## Opt-In Migration And Rollback

Take a consistent private encrypted backup first. Enabling management creates only the additive credential, audit and rate tables; the existing credential table receives a default Legacy preset column without widening grants; existing state, notes, attachments, approval and native/scoped agent contracts do not change. Verify read-only old data, owner/agent access, backup integrity and synthetic tests before any live enablement. Ordinary workspace JSON export intentionally excludes credentials, digests, rate/audit private tables; provision new keys on a destination rather than copying them. An encrypted full SQLite backup may contain digests and audit metadata; protect it as sensitive. When restoring an older snapshot, keep `REST_MACHINE_ENABLED=0` before startup and until the owner has revoked restored credentials and created new ones; older snapshots must not resurrect revoked access. For rollback, keep machine disabled, retain all added records, and restore the prior compatible image/backup only after verifying state integrity. Never downgrade a live database to an older binary that cannot read its record schema. No forced hosting or automatic migration.

## GitHub Verification Connection

The human-only [GitHub](github-connection.md) setting is separate from agent API credentials. A GitHub verification failure can contain bounded reason, retryAt, retryable and ownerInputRequired fields; retain exact state and reconcile the same operation rather than duplicate work or infer approval.

### Advisory Skill Version

`GET /api/v1/skill-version` is an authenticated lightweight read, with no additional workspace snapshot or provider request. A Full Agent Access workflow can submit the `skill.version` nonblocking startup observation. See [Skill Startup Version Signal](skill-version.md) for bounded fields and deduplication; no new approval or action authority.

### Human Approval Confirmations (Not Machine REST)

Authenticated human applications advertise `approvalReceiptVersion:3` in workspace views. `POST /api/v3/actions` accepts only guarded `issue.approve` and `pm.decide` with existing exact action ID, guard token and revision. It returns a compact exact committed receipt after atomic commit, with action ID, canonical action digest, committed revision (null only for historical receipts written before the field existed), and current revision. `GET /api/v3/action-receipts/{actionId}?digest={digest}` returns `committed` only from the existing durable matching client-action event; missing is `unknown`, a mismatched digest is conflict. No review payload is returned. Machine credentials cannot use owner routes; all prior human and v2 revision-only behavior stays compatible. After uncertain transport, applications reconcile by GET and never automatically replay approval writes. New actions require the current guard.

`GET /api/v3/workspace?view=today|projects|issues|reviews|workshops|activity|manager|detail` is authenticated human-only. It returns a revision-consistent owner view with exact current action guards; Activity/detail retains historical records when explicitly requested. For an unchanged view, submit the same observed revision with its original `observedAt`; the response is a small `unchanged: true` receipt while the revision and time-dependent worker status are still valid. The client must keep that exact view and observation, and never treat a partial view as a complete mutation or historical snapshot. Legacy `GET /api/state` remains available.

### Agent Workflow Capability Matrix (Nine Phases)

Full Agent Access is a scoped service identity, not an owner identity. Every write uses the exact registered source and revision/fence/receipt applicable to that operation. A 409 is a reconciliation condition, not permission to repeat an uncertain provider action.

| Phase | Supported Machine Operations | Human-Only Boundary |
|---|---|---|
| 1 Ideation | GET active/changes/records; POST intakes with exact idempotency and optional 1–8 proposed scopes; intake.split before approval; issue.adopt_request receipt-only initiation | Owner agreement/authenticated provenance cannot be fabricated |
| 2 Issue Draft | issue.draft, issue.duplicate_check, issue.adopt exact existing receipt | Exact Issue Draft Approval, feedback and destructive draft deletion remain owner-only |
| 3 Queue & Dispatch | issue.adapter reserve/created/lookup; issue.order; issue.auto_batch; issue.plan with complete fresh proof for untouched automatic plans; issue.dependencies; issue.queue select/start/requeue_select/requeue_batch; worker.lifecycle start after real provider coordination | Automation settings and manual locks, manual batch alteration, cancellation/retirement authorization are owner-only |
| 4 Implementation | delivery.practice plan/test/task/requalify; worker.lifecycle heartbeat/checkpoint/hold/terminal; scoped issue-linked notes and artifacts | Owner controls/explicit questions remain owner identity where required |
| 5 Qualification | issue.adapter designated PR observation; CI reports; delivery.guide; guide reports; pm.showcase; exact evidence references | PM Testing decision is the second ordinary approval gate |
| 6 Merge | pm.observe, pm.merge_scope, release.record merged/qualified or existing evidence-only scope | No extra owner approval after exact PM; independently verified provider and source guards remain mandatory |
| 7 Release | release.record prepared/publishing/verified/blocked/defer_premerge; qualified Guide evidence | No extra human gate; target/access/rollback and exact prior approved candidate preserved |
| 8 Verify | release.record verified, delivery.guide production_verified, exact provider closure scope/receipt | Never infer publication or completion from progress |
| 9 Cleanup | issue.adapter lookup exact provider closure, worker/ledger release receipts, bounded current next selection | Historical approvals and reports retained; no generic purge or arbitrary owner action |

**Queue contract.** `issue.queue` uses `op`, `issueId`, exact `queueRevision`, observed `activeIssueId` (null if none), and fresh HTTPS `evidenceUrl`. `select` requires Auto-Implementation and an eligible ready root with no active selection; `start` is a read-only preflight for an already selected exact untouched ready root (including manual owner selection), never a worker permit. `requeue_select` and `requeue_batch` additionally require Auto-Order, exact automatic untouched root, no retained worker/PM/retirement/release and an independently observed absent provider claim/fence; batch requires Auto-Batch and `batch` exact current-source `issue.auto_batch` proof, independently checked main/tree. The requeue + ready selection is one CAS, preserves prior selection history, exact approvals/member order, and never preempts actual work. `issue.plan` maintains only an untouched *automatic* future planned batch with renewed compatibility proof and exact members; `issue.batch` remains a rejected legacy alias without that proof. Auto-Batch future planning itself remains independent of Auto-Implementation and Auto-Order.

**Prerequisites.** `issue.dependencies` requires exact untouched approved issue, `draftRevision`, `queueRevision`, `evidenceUrl` and up to 20 distinct `{projectId,issueId,draftRevision,repositoryId,externalId}` references. Unknown, changed, cyclic or oversized graphs fail closed. Readiness requires exact recorded completed provider closure; an unstarted dependent work item remains Blocked, independent ready items can dispatch, and verified closure reconsiders directly dependent projects under their existing owner Auto-Implementation settings. Compact reads return readiness and the supplied exact references without returning foreign original issue records. No new access grant, arbitrary owner route or approval bypass.

**Obsolete approved requests (owner-only disposition).** An agent may submit `issue.adapter` with `op:"supersede_observe"`, exact draft revision, attemptId (null for an unattempted approved request), and `lookup:{provider,repositoryId,sourceUrl,marker,title,body,outcome:"not_found",matches:0,coverage:{openIssuesComplete:true,closedIssuesComplete:true,exactMarkerChecked:true,issuesExamined},observedAt,evidenceUrl}`. The body includes the exact approved provider marker. Complete independent scoped provider lookup must be fresh within 60 seconds and bind the exact repository. A zero-match observation neither proves an unknown write failed nor permits a retry. Incomplete, conflicting, stale, or in-progress reservation evidence is rejected. The owner alone can use `issue.cancel_unmaterialized` with the exact project, issue, draftRevision, attemptId, returned lookupId, reason and affirmative confirmCancel. The original approval, intake, attempt and cancellation event remain auditable; this is an exceptional owner disposition, not a third delivery gate. A later `issue.adapter lookup` with one fresh exact provider receipt records an immutable unexpected receipt without linking, reopening, closing, adopting or creating any issue, and shows a separate reconciliation alert. Original history remains available through exact records.
