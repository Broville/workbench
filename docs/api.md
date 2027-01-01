# Workbench API (Agent-Neutral)
This document describes the compatible owner API and integration boundaries. For newer queue, private attachment, PM and Guide features see [Using Workbench](usage.md); the Site MCP interface is described in [Sites hosting](sites-hosting.md#d-use-the-workspace-and-agent-access). Single-owner instance, not multi-tenant. A single service owns all state; multiple clients can read and write that instance. All examples are fictional. No account or provider names in defaults.

`GET /api/state` returns JSON:
```json
{
 "schemaVersion":1,"revision":0,
 "projects":[{"id":"p1","name":"Atlas","description":"Offline mapping tool","status":"active","objective":"Ship a tested preview","sourceUrl":"https://example.com/project"}],
 "workstreams":[{"id":"w1","projectId":"p1","title":"Map rendering","status":"running","nextStep":"Verify phone viewport","updatedAt":"2026-01-01T12:00:00Z","evidenceUrl":""}],
 "reviews":[{"id":"r1","projectId":"p1","title":"Choose map styling","description":"Compare two original previews","status":"pending","options":[{"id":"a","label":"A — Paper","description":"High contrast","mediaUrl":"/assets/paper.svg"},{"id":"b","label":"B — Night","description":"Muted palette","mediaUrl":"/assets/night.svg"}],"decision":null}],
 "captures":[{"id":"c1","projectId":null,"text":"Try a revised onboarding flow","createdAt":"2026-01-01T12:00:00Z"}],
 "events":[{"id":"e1","projectId":"p1","type":"workstream.update","summary":"Map rendering started","createdAt":"2026-01-01T12:00:00Z","evidenceUrl":""}]
}
```
Project status: active, waiting, complete, shelved. Workstream status: queued, running, waiting, blocked, verified, paused (stale = derived based on age, no false "running" status). Review status pending or decided. A decision is {"optionId":"a","grade":"A-","notes":"Readable on phone","createdAt":"..."}; grades A++, A+, A, A-, B+, B, B-, C+, C, C-, D, F or empty. Evidence URLs optional; not verification by themselves. Timestamps ISO UTC. IDs opaque. Data is user-entered/reported until independently verified.
`POST /api/actions` accepts `{"revision":0,"type":"capture.create","payload":{"text":"...","projectId":null}}` and returns the full updated state. On conflict 409 `{"error":"Conflict","revision":n}`; refresh and retry after user checks. No arbitrary commands or privileged execution. Accepted actions:
- project.create {name,description,objective,sourceUrl}
- workstream.create {projectId,title,nextStep}
- workstream.update {id,status,nextStep,evidenceUrl}
- review.create {projectId,title,description,options:[{id,label,description,mediaUrl}]}
- review.decide {id,optionId,grade,notes}
- capture.create {projectId:null or id,text}
- event.record {projectId:null or id,type,summary,evidenceUrl}
Server validates action fields, unique options, IDs, supported statuses, URL safety and size, appends event on mutation and increments revision. No review action represents permission to deploy or run tools. Web app uses same origin; Mac config arbitrary base URL, optional explicit Bearer, never embed secrets; local loopback test. Avoid displaying any raw HTML from state. Generic sample data only, private instance starts empty unless explicit sample flag.

### Integration examples
```sh
node scripts/workbench.mjs state
# Save a JSON action using the revision from the preceding response.
node scripts/workbench.mjs action /path/to/private/action.json
```
For a protected remote instance, use `WORKBENCH_URL=https://workbench.example.com` plus an authorized access token in the process environment; do not commit or paste credentials. Some deployments use a Cloudflare application JWT in `WORKBENCH_ACCESS_JWT`, others use Managed OAuth `WORKBENCH_TOKEN`. The app never consumes a review as permission to execute anything.

### Activity projection (v0.4)
Events retain the existing id, projectId, type, summary, createdAt and evidenceUrl fields. New workstream and review lifecycle events optionally include entityId, title, status and nextStep snapshots; older clients safely ignore these fields. The Activity feed groups exact entity updates within one hour; for older events it only infers an identity from an unambiguous same-project workstream title and deterministic event format. No event is deleted. Legacy next steps are labeled current, never historical. Raw history and independent project/status color preferences are client-side only; proof links and reported statuses are not independent verification.

### Compatible structured persistence
Existing authenticated owner state/action responses remain schema 1 for client compatibility. Interactive workspace reads use revision-consistent, bounded database pages if the legacy snapshot exceeds its export limit; they retain the complete workspace and action guards. The legacy snapshot/export limit itself is unchanged. Workstreams also include server-derived observation/expiry and reported provenance. See [v2 records/actions and migration](foundation.md) for bounded history and revision-locked pages.

### Registry and lifecycle (v0.6)

The owner may register/edit project identity, request shelf/unshelf and record exact worker control requests through the same revisioned endpoint. Both clients consume additive server project lifecycle projection. Existing status/decision/capture contracts remain. See [the scoped lifecycle contract](lifecycle.md).

The managed queue adds authenticated owner actions and explicitly scoped reporter types for durable issue intake, draft revisions, one-attempt provider receipts, issue library paging and managed queue. See [pipeline contract](pipeline.md); the existing owner, reporter and decision-reader boundaries do not change.

## REST Agent Workflow

The optional versioned [REST API](rest-api.md) exposes Read Only and Full Agent Access presets, including guarded typed agent workflow operations. Existing legacy grants and human-only Issue Draft and PM Testing approvals remain unchanged. See the [OpenAPI reference](openapi.json).
