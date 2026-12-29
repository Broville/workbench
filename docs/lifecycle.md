# Project Registry and Worker Lifecycle

The lifecycle contract extends the owner API, scoped agent reporting and structured store. Workbench remains a private single-owner, agent-neutral record and decision console. It does not create repositories, launch processes, run commands, grant external authority, or schedule work. Issue intake, private uploads and PM gates use the shared store and the separately described [queue](pipeline.md) and [review workflow](usage.md). Workbench does not dispatch workers.

## Registration and source provenance

`project.create` still accepts the old fields and preserves legacy project IDs. New UI registration collects an explicit stable `identity: {provider, externalId}`. For GitHub use its numeric repository ID (not display name or path), plus the HTTPS repository source URL. Local projects use a stable owner/adapter ID and may omit a URL; hosted and other adapter keys require an HTTPS source link. IDs are case-sensitive, provider keys normalized to lowercase. The additive SQLite/D1 identity index and transactional checks reject duplicate provider identities. No network lookup or credential is inferred from a URL.

`project.update` accepts `id,name,description,objective,sourceUrl,identity?,sourceEvidenceUrl?`. An existing registered identity is immutable, and a legacy project may register its identity once. Rename/move the display name or URL without creating a duplicate project. An optional source evidence link records an owner-attested receipt tied to the exact identity and URL, with timestamp. Changing the URL without a matching new receipt clears the old receipt. This validates identity/URL structure and records evidence; it does **not** independently query GitHub or a local machine to prove the source, and never creates external work. Provider-native verification adapters remain explicitly configured external integrations.

## Exactly one retained worker per project

An existing authorized reporting principal can report a worker only if its configured grant explicitly includes `worker.lifecycle`, the exact project, and an assigned existing workstream ID (or an existing stream owned by its stable workstream key). No owner credentials or new service token are created. Legacy `progress` reports remain supported; status "running" alone is never an active worker lease. No new commands or permission to execute tools are granted by any response.

Use the existing `POST /api/report` and portable report CLI with an explicit owner-configured reporting credential. Example **fictional** start:

```json
{"type":"worker.lifecycle","reportId":"fixture-start-1","projectId":"atlas","workstreamId":"map","op":"start","taskId":"fixture-task","runId":"fixture-run","generation":1,"seq":0,"observedAt":"2026-12-28T18:00:00.000Z","summary":"Fictional worker started"}
```

- Task and run IDs are opaque; project generation increases monotonically per new attempt (start sequence zero). A retained run owns the project until exact terminal acknowledgement. Concurrent workers on distinct projects are allowed; a paused, stale or stopping run still retains its own project, so competing starts fail. The worker lease is 5 minutes from server receipt; send fresh heartbeat at least once per minute. Lease operations require observedAt within one minute of server receipt. Monotonic report sequence and observation time fence stale/out-of-order attempts. The worker must not treat losing a lease as permission to continue/supersede. Exact report-ID replay yields the original receipt, not an extra event; use `observe` to see the current control state.
- `heartbeat` records the current attributed observation and extends a still-fresh retained lease. `checkpoint` additionally records an exact checkpointId and HTTPS evidence link. It is not storage of a checkpoint file or independent proof.
- `observe` is an expressly scoped, read-only POST using the same exact project/workstream/task/run/generation and authorized reporter. It returns only its own bounded worker receipt (taskId, runId, generation, lastSeq, phase, leaseExpiresAt, checkpointId, requestedAction, controlId), no workspace, other workers or owner records. It does not renew, advance sequence, write an event or grant new authority.
- Owner `worker.control` receives exact projectId, taskId, runId, generation and action `pause`, `resume`, `recover` or `cancel`, explicit reason/resume condition for pause, plus reconciliation evidence URL for recovery. It records an immutable control request ID with the exact run. It is not a remote command or proof the worker stopped. Requesting pause/cancel keeps ownership; an acknowledged stopped/checkpointed run does not silently resume.
- `hold` is a worker-initiated, intentional checkpoint-backed resource hold while its lease is current. It requires checkpointId, evidence URL, explicit holdReason and resumeCondition; no lease stays active. If the condition is observed by the authenticated worker as satisfied before work restarts, `hold_ready` records the same checkpoint and fresh condition evidence without renewing a lease; the project becomes Waiting (awaiting actual continuation). For a voluntary resource hold, `hold_resume` accepts the same retained task/run/generation/checkpoint, fresh observation and evidence of the condition being satisfied; it needs no new routine owner approval. An owner pause or subsequent Shelf changes the resume boundary to explicit owner resume. This is a scoped state record, not an execution command or new approval gate.
- `pause_ack` requires the latest controlId, fresh sequence, checkpointId and HTTPS evidence of stopped/checkpointed state. `resume_ack` and `recover_ack` require exact current controlId and retained checkpointId plus a fresh observation; only then renew a lease. Recovery request requires expired current running lease plus checkpoint and owner reconciliation evidence. If no checkpoint, retain ownership and request exact cancellation instead; never reassign the uncertain run automatically. `cancel_ack` requires exact current cancel controlId and terminal evidence.
- `success` / `failure` require terminal evidence URL and exact owned task/run/generation plus newer sequence. Cancellation and terminal reports do not renew the lease. They produce an immutable attributed terminal receipt; next generation may then start through authorized external work. A late valid exact terminal acknowledgement can resolve an expired run without reviving it. Legacy manual status or progress cannot mutate a workstream whose worker run is retained.
- `project.shelf` queues pause for a retained worker and reserves the shelf state until stop/checkpoint or terminal acknowledgement. With no running ownership, or a checkpointed pause, it shelves immediately. `project.unshelf` restores inspection/access and does not automatically resume. Withdrawing an unfinished shelf request does not reverse a previously requested pause. All events, reviews and evidence remain intact.

Old reported activity, worker events, control receipts and project identity are retained by the existing structured CAS transaction. No private artifact bytes are exposed.

## Status

Server-derived project lanes in snapshot and bounded project records are:

- **Needs Review:** a pending review, not ordinary dependencies. An active lease remains visible separately when owner attention overlaps.
- **Actively Working:** a current authenticated worker lease; stopping requests remain active only while the worker lease is current and ownership retained.
- **Verification Pending:** expired lease or exact recovery awaiting acknowledgement. Neither completed nor safe to reassign.
- **On Hold:** acknowledged intentional checkpointed pause or requested resume not yet acknowledged; explicit hold reason and resume condition, without a live lease. A requested pause without acknowledgement is not On Hold.
- **Waiting:** no active evidence, queued/manual report, cancel waiting without lease, or latest failed/cancelled task.
- **Completed:** latest attributed terminal success receipt/evidence; not independent verification of every project deliverable. Legacy reported completion without a terminal receipt is Verification Pending; original status retained.
- **Shelved:** actual acknowledged shelf; history and reviews remain readable.

Workstream running observations use the shorter exact worker lease when leased; unbound progress reports still use the prior conservative reported expiry. Web and SwiftUI consume the same server projection and expire cached leases conservatively; a disconnected client does not represent last-known activity as current. Conditional background refresh avoids interrupting web form input and preserves native selection. No independent verification is inferred from a heartbeat or evidence link.

## Migration and tests

Apply the additive schema before hosted use; existing projects without identity remain readable and editable, old events and report receipts unchanged. Keep the original migration backup and v2 restore capability. Legacy downgrade is refused for registered/lifecycle records because earlier writers cannot enforce those invariants.

Run `npm test`. The existing test suite and new lifecycle tests exercise duplicate provider IDs, concurrent different-project leases, stale/duplicate/out-of-order reports, scoped controls and read-only own-run polling, exact checkpoint, shelf/restore, guarded resume/recovery and terminal receipts against synthetic reducers and structured local/D1-shaped adapters. Native macOS CI verifies the actual SwiftUI hidden layout and API against a disposable legacy fixture with synthetic worker reports, not real remote workers. The optional real Chromium `scripts/qa-lifecycle-browser.mjs` uses a disposable localhost fixture and a clearly labeled synthetic worker adapter to acknowledge UI control requests for desktop, tablet and phone. Neither production nor a live credential/server is touched.
