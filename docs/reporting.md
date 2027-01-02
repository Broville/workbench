# Agent Reporting

A provider-neutral, write-scoped reporting contract. Any authorized tool or person can send JSON; no vendor SDK, model, or chat history access is required. It is distinct from the owner API and never executes the report. The hosted transport uses Cloudflare Access service identity; self-hosted integrations may implement another authenticated transport to the same shared reducer.

## Authentication and scope

Set up one **separate**, narrowly scoped Access application for the exact `/api/report` path, with a Service Auth policy referencing only intended reporting service token IDs. Do not add these service identities to the owner's application. Use a short expiry and rotate/revoke credentials as needed. The Worker validates the signed Access assertion against the separate report audience and the service token Client ID in `common_name`; rejects user identities, mixed/incorrect audiences, other paths, and GET. The owner application continues to require the owner's identity and authenticated browser session. No service token can list workspace content, approve decisions, change unrelated work, publish, delete or run a command.

An operator supplies server-side `REPORT_AUDIENCE` and `REPORTER_GRANTS` (JSON string). Example **fictional** grant:
```json
[{"id":"build-bot","label":"Build Bot","clientId":"fictional.access","enabled":true,"projects":["atlas"],"workstreams":["map"],"types":["progress","event","review.request"]}]
```
Only grant exact authorized project and existing-workstream IDs; stable keyed new workstreams must be owned by their reporter. Omit or disable a grant to disable its origin authorization. Use individual service identities, not a shared team-wide credential. Keep token secrets in the authorized agent's secure store or a file readable only by the local owner; never include in the app, web assets, public repo, screenshots, transcripts, report body, or shell arguments. The grant file and deployment configuration remain private. Application-side scope checks complement the edge policy.

## Report API

`POST /api/report`, content-type application/json and machine-only access. No owner revision or workspace read needed. Every report has:
- `type`: progress, event, or review.request.
- `reportId`: stable, unique per reporter, 1–100 safe ID characters. **Retry the identical payload with the same ID** following network uncertainty.
- `projectId`: exact configured project ID.
- `observedAt`: ISO UTC timestamp within seven days and not materially in the future.
- `summary`: concise fact, not a command or chain of thought.
- `evidenceUrl`: optional HTTPS link, required for a report claiming verified status. Do not embed secrets in URLs.

Progress report either targets an exact assigned existing workstream or creates/continues an agent-owned stable key:
```json
{"type":"progress","reportId":"build-17-test","projectId":"atlas","observedAt":"2026-12-28T17:00:00Z","summary":"Recorded completion of the test suite.","workstreamId":"map","status":"verified","nextStep":"Human review","evidenceUrl":"https://example.com/results"}
```
For a new or agent-owned stream replace workstreamId with `workstreamKey` (stable) and `title`. Status values: queued, running, waiting, blocked, verified, paused. An older observation cannot overwrite newer work; an owner-paused stream cannot be resumed by a reporter. The UI distinguishes reported verification from independent verification.
For `event`, only common fields. For `review.request`, include `title`, `description`, and `options` (2–12 with unique IDs, label, optional description, optional same-origin /assets/ media URL). Reports cannot select or grade a review. External evidence links are not automatically opened; no third-party media previews through the report endpoint.

A new accepted report returns 201, duplicate exact replay 200, unauthorized 403, malformed 400, conflicting ID/stale observation/paused work 409. Response contains only accepted/duplicate/reportId, never private project state. D1 compare-and-swap serializes concurrent mutations; after an ambiguous request re-send **identical report ID and payload**. Reports are attributed to the authenticated principal, never a supplied actor name.

```sh
# Workbench environment/credential configuration stays outside the repo.
node scripts/report.mjs /path/to/report.json
```
Set WORKBENCH_REPORT_URL to the exact HTTPS /api/report; supply WORKBENCH_REPORT_CLIENT_ID and WORKBENCH_REPORT_CLIENT_SECRET from secure owner-configured storage. The CLI never reads the workspace, follows redirects, or prints credentials.

## Deployment checklist

1. Verify the owner SSO remains unchanged (root, assets and owner API).
2. Create a separate Access service token and exact-path application. Configure the grant, build with example config, deploy only to the intended private instance.
3. Verify agent only POST works, no service credential can GET owner state, POST owner actions, access root/static assets or choose a decision; anonymous and wrong-token requests fail. Test dedup, scope, expiry, concurrent work, and owner-paused stream behavior before real reports.
4. Roll back by disabling the reporter grant or revoking its dedicated token; do not weaken the owner gate. Review events and source links are informational reports, never action approvals.

The generic source includes no real reporter credentials, grant configuration, or projects. Initial scope does not automatically ingest other chat histories or expose native Dot internals.

### Worker lifecycle extension (v0.6)

Existing progress/event/review grants and receipt fields are unchanged. An existing explicitly configured reporting principal with the additional `worker.lifecycle` type may report a lease, checkpoint, acknowledgement or terminal outcome for its exact assigned project/workstream. Only this type returns its own bounded worker receipt; observe is read-only, does not advance revision/lease, and cannot read owner workspace state. It never authorizes tool execution. See [registry and lifecycle contract](lifecycle.md) for exact generation, sequence, controlId, operations and recovery semantics.

Optional managed-queue types `issue.adapter`, `issue.draft`, `issue.order`, `issue.adopt` and `issue.batch` require explicit grant configuration. See [pipeline contract](pipeline.md) for exact approval, reservation/reconciliation, replay and order-recommendation rules. No existing grant is widened.

Source verification is part of the agent’s delivery responsibility; ordinary issue/provider receipts, worker reports, PM checks and Guide evidence never require manual owner configuration of reconciliation kinds or intervals. Existing optional `adapter.event`, `adapter.observe` and `adapter.due` contracts remain read-only capability-scoped reporting for previously configured projects. Do not change owner settings, manufacture observations, or treat evidence as external action authority.

## Private Agent Visual Workshop

With a project-specific grant that includes `review.workshop`, prepare each original using the private attachment scope `{projectId,kind:"review",sourceId}`, upload the exact bytes, finish and seal. Send the following through the authorized reporter or hosted `report_project`:

- `type: "review.workshop"`, `projectId`, stable `sourceId`, unique `reportId`, recent UTC `observedAt`.
- `title`, `description`, `options`: two to five distinct sealed raster artifact IDs supplied as `{artifactId,label,description}`.
- Optional `artifactIds` for support files, `evidenceUrl`, and exact previous lineage `previousReviewId` plus `previousDraftRevision`.

The accepted receipt returns `reviewId`, revision, immutable server visual IDs and `approval:false`. Exact retry of the same source is safe; changed source content, unknown/wrong-project/unsealed images, or invalid lineage fail. The owner opens Review Studio to choose, grade and comment. This is visual feedback only, not issue approval, code change, PM Testing, merge or release authority.

## Evidence-Only GitHub PM Review

Use only for an owner-approved read-only audit with no repository changes. The draft title begins Audit, Analyze, Assess, Investigate, Inspect or Review, and the approved body contains the exact standalone line `Work Mode: Evidence Only (No Repository Changes)`. The existing generated “Analyze the current state.” legacy draft also qualifies without rewriting its approved provider issue. Do not classify implementation, deployment, code modification, or an issue with an already verified designated PR as evidence-only.

1. Verify the actual issue/marker/body and repository identity. Record the exact starting revision and independently verify the same ending revision and no repository changes. Send the normal fresh `issue.adapter` lookup receipt with `noCode: {startRevision, sourceRevision, sourceUrl, noSourceChanges: true}`. Both revisions are the same full 40-character SHA; source URL is the target repository's exact commit URL. Omit PR/check fields entirely.
2. Report actual worker terminal `success` for the selected issue and workstream with the direct evidence URL. Seal optional private evidence on attachment scope `{projectId, kind:"pm_showcase", sourceId: issueId + ":" + reviewRevision}`. Link actual findings and test/review steps; only report actual applicable check evidence. An empty checks list is valid for no-code work.
3. Publish `pm.showcase` with `candidateType:"evidence_only"`, `candidate:"evidence:<sourceRevision>:<generation>:<terminalSequence>:<reviewRevision>"`, `mergeAfterPM:false`, the same terminal evidence URL and review revision, no batch membership, and the sealed artifact IDs. Workbench binds the exact approved draft, source revision, terminal worker identity and private evidence to the review.
4. Owner PM approval is still required. A reporter explicitly granted `pm.evidence_scope` can read the exact approved closure scope using `projectId, issueId, id, revision, candidate` plus normal type/report ID/timestamp. It is not an execution permit. Independently verify the real provider issue and source have not changed and ensure closure authorization. Close the real issue only under that authorization, and report its actual fresh closed-state receipt, including the same no-code source attestation. Only the verified provider closure advances Workbench's queue. No fake PR, build, CI, merge or release. Changed source/terminal or requested changes require a fresh PM review; never reuse stale approval.

The normal GitHub code-bearing PR/checks contract, Local/Site candidates, and approved combined PR batches are unchanged. Evidence-only work is not eligible for batching with code work.

### Owner-Authorized Retirement (Not Planned)

Retirement is a separate owner decision, not PM Testing success. It neither grants merge/release/delete authority nor makes a failed or obsolete candidate successful. In the selected non-batch Issue Library root, the owner opens **Retire Selected Root**, reviews the exact provider identity, draft revision, selected queue revision and worker/checkpoint, enters a reason, optionally chooses an approved queued replacement, and explicitly approves. The root remains selected. A retained worker must have an acknowledged checkpoint; the owner decision requests cancellation on the same generation. The worker must independently stop and acknowledge its actual terminal result with evidence. Never start a successor until the old root is verified retired.

Use the existing project-scoped `issue.adapter` grant, not a new permission. For GitHub, read the exact current provider issue (canonical ID, number, title/body/marker and existing designated PR/checks identity, if any) and submit `op:"retire_scope"`, `issueId`, `draftRevision`, `retirementId` from the recorded owner decision, a unique `reportId`, fresh `observedAt`, and the existing exact **open** receipt. Only a returned `retirementPermit:true` authorizes one external closure of that exact issue as GitHub `state:"closed", state_reason:"not_planned"`, provided the independent provider action is authorized. It does not authorize a PR, merge, release, delete, or second write. Save the returned `attemptId`.

After the actual closure attempt, independently read the provider. Submit `op:"retire_lookup"` with the same retirement/attempt IDs and fresh exact source-bound receipt, including `stateReason:"not_planned"` only when the provider actually reports it. A lost result is lookup-only; still open stays verification pending and no repeat permit is issued. Changed source, stale receipts, ordinary completed/duplicate closure, or a still-retained worker fail closed; report the conflict honestly, never fake a result or bypass with ordinary lookup/PM. Local/Site selected roots use the same `retire_scope` after the owner decision and actual stopped-worker proof, without a provider receipt or external attempt. Workbench then records retirement internally.

The old issue, source, approval, checkpoint, terminal evidence, prior PM decisions and optional replacement remain visible in history as Retired · Not Planned. Only verified retirement clears the selection; normal queue ordering/automation selects the next eligible root, never implicitly starts it. Batches remain on their existing successful PM pathway; retire an individual root only outside a batch.

### Durable Owner Decisions On Selected Issues

Publish an actual owner-input blocker through the existing scoped question reporter, before notifying chat or voice. A checkpoint-backed owner-input worker hold explicitly reports `ownerInputRequired: true`; ordinary CI and resource waits omit it. The existing `question.request` payload carries a `scope` with `issueId`, `draftRevision`, `externalId`, exact current `candidate` (null if no designated PR), ordered `batchIssueIds` (single root if not batched), `runId`, `generation`, `checkpointId`, and concrete `reason`. These must match the current retained worker and approved selected issue. One pending question per exact checkpoint is allowed. General or historical non-blocking questions remain separate.

Review Studio is the source of truth. Reference the stable review ID or exact pending title in notifications. Only an authenticated owner action `question.respond` can record a response. If an integration has a genuine owner-authenticated channel, it may submit the same action with `channel: "chat"` or `"voice"` and unique `sourceId`; the ordinary Workbench response uses `workbench`. A project reporter cannot answer, impersonate an owner, bypass a platform confirmation or claim that a response authorized provider actions. Where no authenticated channel bridge exists, direct the owner to the same Workbench record instead of inventing an answer. `question.observe` returns exact same-record current scope, status and resolution, with no execution authority.

If the verified hold condition is satisfied independently before the owner answers, the exact worker reports `hold_ready` with the actual condition evidence URL. The linked question becomes No Longer Required, retains its history without a fake answer, and no lease is renewed. Changed source, root or checkpoint also invalidates pending exact questions. An unrelated project's question remains unaffected. Resume using the existing actual lifecycle contract only after checking independent evidence and any still-required platform authorization.

### Per-Project CI Policy And Qualified Fallback

Read `project.ciPolicy` in the scoped `get_project` response. Unset projects present revision 0 defaults without changing stored data: standard Linux code/package verification required, native compatibility opt-in, GitHub First and qualified alternate route eligible only with independent permission. The owner's explicit `ci.configure` action sets exact `policyRevision`, `standardLinux:{github,local,priority}`, and `compatibility:{linux,macos,windows}` routes (each with `required,github,local,priority`). Each policy is independent; do not write it as an agent. It is neither runner registration nor authority to access local hardware, spend money, install tools or override confirmations.

Always independently inventory the exact repository's required checks, actual application compatibility and current branch-protection/ruleset requirements. Standard Linux code/lint/test/package verification is **not** Linux-native compatibility. A web-only or library project (including Broville Skills standard code/package validation and Tsurreal web-first) needs no native compatibility matrix unless independently required. Existing provider/workflow requirements remain authoritative even if the owner turns off optional compatibility; report mismatch and resolve with owner/provider, never silently suppress checks.

The optional advisory `node scripts/plan-ci.mjs` takes JSON on stdin: `{policy,candidate:{head,tree,requirementsVerified:true,checks,observations,runners}}`. Each independent check has `id,lane,os,command,required,providerRequired`; lanes standardLinux/linux/macos/windows; OS linux/macos/windows. Each runner inventory has `kind:github|local,os,runnerId,location,online,toolchain,resources,authorized,permissionSatisfied,paid` (the positive values and paid:false require actual evidence). Each exact observation has `checkId,head,tree,os,command,kind,runnerId,location,status,verified,executed,evidenceUrl`; a protected provider pass also needs `providerCheckVerified:true`. Do not attest fields without independent current evidence. Actual source, commands, OS, execution location and logs must match; no fake hosted status for local checks.

Run no duplicate exact successful or already-running/queued check. If preferred route cannot execute (infrastructure unavailability before execution, offline/incompatible resource, lacking permissions), use only an enabled, suitable, authorized alternate for the same exact check. Actual failure blocks rather than falling back; investigate/remediate and requalify. A required provider check may require hosted proof and cannot be replaced by local success. If no enabled authorized compatible runner is available, retain actual hold/checkpoint and report the concrete blocker; create a durable exact owner question only if a genuine owner decision is necessary. The planner outputs recommendation/reuse/pending/blocked and never grants execution, approval or writes provider status. All usual PM gates remain, with truthful actual evidence.


## Agent-Managed Field Guide Environment Inventory

The project has one Development Field Guide, covering all designated current environments and retained historical/preview releases. There is no owner-facing environment editor. Existing environment lists and archived evidence are retained; `guide.configure` is retired. An agent first verifies actual project release topology, then reports `guide.inventory` under the exact enabled project and registered provider identity, with current Guide revision (zero if absent), fresh observation, immutable inventory key and HTTPS evidence per environment. Example, fictional only:

```json
{"type":"guide.inventory","reportId":"fixture-guide-inventory-1","projectId":"fixture-project","observedAt":"2026-12-29T18:00:00.000Z","expectedRevision":0,"record":{"key":"fixture-topology-1","identity":{"provider":"github","externalId":"123456"},"environments":[{"name":"Production","status":"observed","buildId":"exact-deployed-build","reason":"Verified release topology","evidenceUrl":"https://example.test/deploy/production"},{"name":"Canary","status":"unavailable","reason":"Canary not currently reachable","evidenceUrl":"https://example.test/deploy/canary"}]}}
```

The standalone reporter requires explicit `guide.inventory` type and project scope. The private Site already requires owner-enabled exact project access; no additional project grant or provider execution is created. Inventory is an attributed verified-source observation, not independent provider inspection or release approval. An observed environment/build does not itself verify Guide coverage; a complete `guide.release` must match its observed build and pass the existing immutable capture/reference/viewport validation. New/changed/unavailable environments remain unavailable until appropriate complete evidence arrives. Existing required environments must remain represented; an unavailable environment is not silently removed. Current/historical release records and prior evidence survive inventory changes. Aggregate Guide verification requires every designated current environment to have a retained exact complete current manifest. The agent reads the current Guide revision before any update and never invents topology or deployment proof. A historical archive pointer restore changes no deployment.


## Exact Post-PM Release Provenance

For a project with an explicitly owner-authorized normal current-main release policy, include optional `releasePlan` in the exact GitHub PM Showcase. This is review content, not a new permission. The owner sees and approves the exact candidate tree, project release-policy evidence, private target Site ID/origin, prior private checkout SHA, prior canonical release SHA, rollback version ID and ACL revision. Read `productionAuthorized` and `normalDeliveryAuthorized` from the actual current authenticated PM decision and independently read `pm.merge_scope`; normal approved deployable plans may return true, while source-only or explicitly restricted promotions do not authorize Production. `executionPermit:false` remains mandatory: the receipt describes exact owner intent, not independent platform execution authorization. Follow the [initial owner PM approval handoff](delivery.md#initial-owner-pm-approval-handoff-to-the-release-executor) before dispatch; do not infer or invent owner context. Exact deployable and source-only plans remain required as applicable to GitHub delivery; evidence-only audits do not receive release authority.

The approved plan is immutable at that revision. With an existing exact project-scoped `release.record` grant, the same reporter may submit `projectId, issueId, id` (exact PM review), `revision, candidate, phase` and one corresponding typed object, plus the normal report identity and fresh observation. The real worker must already have qualified and terminated successfully. Phase order is:

- `merged` + `merge`: actual repository ID, designated PR URL/head/candidate tree, canonical merge SHA/main SHA/main tree and exact two parents, provider evidence link. A different main tree or additional merge requires reconciliation.
- `qualified` + `qualification`: same canonical main and tree, actual passed status and qualification URL.
- `prepared` + `preparation`: reviewed Site project ID/origin and prior Site SHA/canonical SHA/rollback ID/ACL revision; actual canonical release SHA/tree, tracked bytes digest and private overlay preservation, evidence URL.
- `publishing` + `publication`: actual returned new private Site SHA (never the canonical SHA or previous Site SHA), archive digest, matching saved version and deployment IDs, exact target and canonical source, actual receipt URL.
- `verified` + `verification`: same returned private SHA, version and deployment, live canonical SHA/tree, target origin, known-good rollback, verified healthy, owner-only access, ACL revision and data preserved, direct evidence URL.
- `blocked` + `blocker`: supported real blocker kind `platform_confirmation`, `platform_contract`, `provider` or `verification`, specific reason and evidence URL. An actual initial merge-action denial can be recorded before `merged`; no external mutation or later stage is thereby asserted. Retain the exact owner PM and any prior staged facts; surface the blocker immediately in the owner's conversation once, without fabricated approval, repeat question or automatic alternate publication attempt. Resume only with an independently supported authorized path and actual new verified next-stage evidence. An unresolved blocker is not owner Needs Review unless a genuine owner decision is required by the platform.

An actual source-scoped reporter attests these observations; Workbench does not independently query provider/host or execute the publication. It does not turn report fields into credentials or platform approval. Wrong target/source/tree, stale or reordered observation, missing verification, incompatible phase or unauthorized grant fail closed. For a reviewed plan, provider closure additionally requires verified actual live delivery. The shared web/native status shows release stages rather than generic Waiting; a blocker has an evidence link but no invented Workbench owner review. Existing legacy PM records without plans retain their normal closure contract.

### Exact Premerge Deferral

If a genuine premerge `blocked` release has no merged, qualified, prepared, published or verified facts, the exact same scoped terminal worker may record `release.record` with `phase:"defer_premerge"`, fresh `observedAt`, `priorReleaseDigest` (SHA-256 of the original stored release JSON), and `reconciliation:{outcome:"not_merged_not_published",currentMain,evidenceUrl,target}`. The server independently verifies the registered exact open unmerged PR, old head and tree, current diverged main, and retained work/Staging scope without a release slot or queued release. An existing live target observation includes `targetId,targetOrigin,releaseRevision,releaseId,sourceSha,healthy:true,dataPreserved:true,accessPreserved:true,rollbackReleaseId,evidenceUrl`; source-only plans instead supply `distribution:{branch:"main",sourceSha,evidenceUrl}` and no target. The current source must equal verified current main, not the obsolete candidate. Unknown, changed, merged, published or stale evidence is rejected. The recorded target facts remain attributed observations, not independent host credentials or execution authorization.

The original release record and reconciliation evidence are retained in an immutable issue-linked delivery event; the issue retains a bounded archive ID and digests. Only the live blocked attempt is removed. The original exact PM review, approval, worker and candidate remain historic/current until normal requalification, which requires fresh candidate checks and a new PM decision if the head changes. No new human gate, merge, publication or approval transfer occurs. Read the exact archive through the scoped delivery event endpoint; never reconstruct or delete the old evidence.

The repository's read-only `scripts/release-preflight.mjs <private-input.json>` produces an independently checked local evidence manifest from `canonicalCheckout,siteCheckout,review,canonical,siteOpening` (review from authenticated Workbench, canonical repositoryId/prUrl/candidate/mainSha/mergeSha/tree from independently verified provider, siteOpening from official Sites helper). It verifies canonical Git object bytes/mode, deleted paths, prior exact Site HEAD and unchanged private config except source provenance. The output labels old Site opening SHA separately from canonical release SHA. New private SHA, archive digest and deployment ID remain null until actually returned/observed. Store private evidence outside the public repository; no credentials in inputs or output.


### Historical Workshop Conversation And Agent Notes

The standalone conversation provider and `workshop.observe`, `workshop.claim`, `workshop.reply`, `workshop.generation_claim` and `workshop.generated` runtime operations are retired. Prior conversations, linked drafts, verified private attachments and owner decisions remain immutable historical evidence; no new conversation or provider work may be generated from the removed interface. Genuine Visual Preferences remain supported through `review.workshop` and Review Studio. Use the normal immutable Request Issue intake and the [exact agent note contract](rest-api.md) for issue-scoped delivery context.

### Existing Field Guide Reconciliation

`guide.link` supplies the exact registered project identity and source URL, current link revision, fresh observation, observed existing/absent/unavailable status, and independent HTTPS evidence. An existing link additionally requires a verified canonical HTTPS URL, verified owner/public access and explicit environment/release/source coverage labeled current, historical, candidate or unverified. A pending owner Guide creation request is resolved only by its exact request ID with independently verified existing Guide evidence. No report grants permission to change access, create an external site, or publish a Guide.

### Stalled Terminal Delivery And Already-Completed Recovery

A terminal worker is not proof of PM approval, release, or closure. The shared Command Deck projection exposes `deliveryAlerts` with a stable project/root/worker-generation/candidate/reason key, actual current blocker and next step. Poll this bounded projection through the existing scoped project read. Handle the next action yourself; surface a genuine unresolved blocker once per key rather than opening new issues or repeating approval requests. A routine absent PM immediately after terminal success is preparation work, not a new owner decision. Existing worker observations remain historical; current progress follows the latest actual review/release/Guide state.

For an exceptional already-completed, externally approved and released GitHub root that lacks a native PM (not for normal delivery), independently verify the exact closed-completed issue, its designated merged pull request, candidate and merged tree, required passing checks, actual healthy release, preserved data/access, exact candidate and current Production Guide, and the original authenticated owner's prior manual PM decision. Under the existing scoped `issue.adapter` grant use `op:"recover_observe"` with the ordinary exact closed provider receipt and `recovery`: `tree, mergeSha, parents, mergedAt, releaseSource, deploymentId, deployedAt, healthy, dataPreserved, accessPreserved, qualificationUrl, releaseUrl, mergeUrl, checks:[{label,candidate,status:"passed",required,evidenceUrl}], priorApproval:{channel,sourceId,approvedAt,quote}`. This records already-completed evidence only. The exact current owner may reconcile the prior decision in Issue Library; it closes the local selected root without fabricating an earlier native PM or prospective plan. It grants no merge, deployment, provider closure, deletion or repeat action. Keep the original prior decision timestamp distinct from current reconciliation. Stale, changed, incomplete or still-open real provider evidence fails closed; refresh exact evidence once when genuinely stale, never substitute routes or fabricate receipt data. No ordinary approval gate is introduced.

Earlier generated legacy analysis/research-only intakes with an exact approved title-prefix/full-body and generic criteria can qualify the existing evidence-only path if the scope clearly asks for audit/research and does not instruct implementation. The unchanged-source, no-PR, actual terminal worker, exact authorized owner PM and provider closure checks remain in force. Do not convert an implementation issue to an audit to clear a queue.

### Deleting An Unapproved Issue Draft

The authenticated owner may permanently discard an exact unapproved and unmaterialized draft (pending or changes requested) from Review Studio or Issue Library. The existing owner action `issue.delete_draft` requires `projectId, issueId, draftRevision, confirmDelete:true` with current exact revision/action guard. It is not a provider closure or retirement, and is deliberately not an agent report. Approved, materialized/adopted, reserved, selected, worker-bound or batched roots fail closed. Cancel does not mutate anything. No provider writes occur.

Deletion redacts the target draft and its historical revision/feedback content, retains a minimal content-free tombstone and review-ID reservation to prevent stale source replay, and removes the target from current, paginated, historical, lookup and scoped-agent views. When a request has siblings, its combined free text is replaced by the surviving scopes rather than redisclosing discarded content; other drafts and shared source attachments remain. Existing independent private attachment bytes and notes are not broadly deleted. A genuinely new owner request uses a new source ID. Never use this action to close or retire a provider issue, or treat draft deletion as an implementation/PM approval.

### Skill Startup Advisory

The scoped `skill.version` report records a local startup observation and, for a distinct failure, requests one separate bounded diagnosis without changing selected work, approval or capability. See [Skill Startup Version Signal](skill-version.md).
