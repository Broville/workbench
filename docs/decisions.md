# Decision inbox (v0.3)

A review is an owner's choice, grade and feedback. It is not an authorization to spend, delete, publish, execute commands, expand privileges or bypass another platform's confirmation.

Workbench offers a separate, optional read-only inbox at `GET /api/decisions`. Any explicitly authorized agent can receive decided review preferences without access to the rest of the owner's workspace. It uses a **different** credential and Access application audience from the report-only and owner endpoints. The credential cannot create reports, change decisions, or read owner state.

Configure a dedicated Cloudflare Access self-hosted application on the exact `/api/decisions` path with Service Auth limited to selected decision reader service tokens. Set `DECISION_AUDIENCE` and private `DECISION_GRANTS` (JSON string), e.g. fictional:
```json
[{"id":"review-reader","clientId":"fictional-reader.access","enabled":true,"projects":["atlas"]}]
```
Use `"projects":"all"` only when the owner explicitly authorizes all review decisions, including future projects. A reporting service ID is rejected even if mistakenly included in the reader configuration. An empty grant disables access. Keep token secrets and private config out of the repo. Owner and reporter access policies are unchanged.

## API

The response contains only immutable decided preferences: reviewId, projectId, projectName, title, optionId, optionLabel, grade, owner notes, decidedAt, and reviewPath. No pending reviews, images, other options, captures, source documents, project objectives, owner identity, or workstreams. Each response also has nextCursor (after, afterId), and hasMore. The route cannot perform database writes.

Parameters: optional after (ISO UTC timestamp), afterId (review identifier to disambiguate tied timestamps), limit (1–100, default 50). Ordering is ascending decision time, then ID. Continue with nextCursor while hasMore. A consumer should persist already handled review IDs and overlap a small time window on its next poll, avoiding duplicate actions or late arrivals. Record the acknowledgment separately only once the owner-authorized handling succeeds; do not mark a decision processed before delivery or interpretation.

```sh
node scripts/decisions.mjs
node scripts/decisions.mjs 2026-12-28T17:00:00.000Z review-id
```

Set WORKBENCH_DECISION_URL to the exact HTTPS endpoint and WORKBENCH_DECISION_CLIENT_ID / WORKBENCH_DECISION_CLIENT_SECRET from owner-controlled secure storage. The CLI performs GET only, without following redirects or showing credentials.

Scheduling is the integrator's responsibility. A poll is read-only; verify unauthorized access is blocked, preserve local acknowledgment state, and stop quietly when credentials expire or owner revokes access. Do not infer new work or approval from data supplied by an unverified identity. Do not automatically execute arbitrary commands embedded in review notes.

## Preference decision receipts

A recorded preference remains **pending acknowledgment** until a distinct receipt is recorded. Reading/polling the inbox NEVER implies acknowledgment, authorization, completion, or delivery. These receipts apply to traditional preference reviews only; workshop and structured PM approval/question flows are unchanged. Existing decided records have no automatic or retroactive receipts, and the existing GET response and cursor remain unchanged.

Owner-authenticated revisioned mutations:
- `review.receipt`: `id`, `optionId`, `decidedAt` (exact recorded decision fields), `stage` (`acknowledged` or `handled`), nonempty `note`, optional `evidenceUrl`. The owner attests to an actual confirmation/result; this is not independent verification.
- `project.nextAction`: `id`, `nextAction` (empty clears). It is an owner-recorded priority, not an automatically started task.
- `review.pin`: `id`, `reviewUrl` (empty clears), allowed only before decision. Review creation also accepts `reviewUrl`. Configure optional `PAGES_REVIEW_ORIGIN`, e.g. `https://pages.example.com`, in the private runtime, not the public code. If missing, nonempty pins fail closed. Only HTTPS reader URLs for that exact origin with a canonical UTC ISO timestamp and object ETag are accepted; browser opens the link separately with no Workbench auth header/referrer. On the Pages side, /view/:slug?version=…&etag=… must serve that exact manifest version and raw object ETag; missing/replaced/deleted versions remain unavailable. Workbench stores a pointer only, never Pages HTML, metadata copies, credentials, or review actions. Pins are never returned in the machine inbox or report response and cannot be changed after deciding.

Receipts are append-only per stage, contain server-recorded timestamps, actor/source, note and optional evidence; duplicate stage writes conflict. Handled requires acknowledgment first. Receipt stages are displayed in Today, Review Studio and the project detail across web and native. Project next action is separately edited by the owner.

Optional machine reporting is strictly opt-in: the existing reporter must explicitly receive the additional `decision.receipt` report type, with the same project scope. It can acknowledge/handle ONLY a decided review **it originally requested**, whose exact choice ID and decision timestamp match. Existing grants do not gain this ability, machine GET credentials never write, and the report endpoint cannot change owner next actions, preferences, or Pages pins. A handled machine receipt requires evidence URL and the same reporter as the acknowledgment. Existing report-ID retry deduplication is retained.

Synthetic example (use actual matching identifiers/timestamps, not these sample values):
```json
{"type":"decision.receipt","reportId":"fixture-1","projectId":"atlas","reviewId":"review:fixture","optionId":"a","decidedAt":"2026-12-28T18:00:00.000Z","stage":"acknowledged","observedAt":"2026-12-28T18:01:00.000Z","summary":"Recipient explicitly confirmed receipt"}
```

No automated acknowledgment on polling. Before release: confirm owner-only Access, distinct read-only reader and report token paths, snapshot/restore plan, configure only the intended Pages origin, exercise an owner-led synthetic review through the exact pinned link, then separately approve any new reporter grant. Do not backfill existing historical decisions without explicit confirmation. Native and web should be released together; older clients still decode the additive schema.
