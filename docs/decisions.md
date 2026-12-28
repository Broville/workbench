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
